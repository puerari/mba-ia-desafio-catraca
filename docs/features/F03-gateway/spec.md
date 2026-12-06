# Spec F03 — Gateway de pagamento simulado

Critérios do PRD: CA-F03-01 a CA-F03-04 e CX-02. Regras: R06 (responder sem esperar o gateway), base para R08 e R11.
Consome da F01: registro de features, `ctx.config`, compose/harness, helpers de teste.

## Decisão: gateway como serviço externo de verdade

O brief diz que o pagamento passa por um gateway **externo**. Em vez de um `setTimeout` dentro da aplicação, o gateway simulado é um **processo separado** (container `gateway`, mesma imagem, outro comando) que conversa com a aplicação só por HTTP:

```text
app ── POST /charges {chargeId, cardNumber, amountCents, callbackUrl} ──▶ gateway
app ◀────────────────────── 202 {chargeId, status:"processing"} ───────── gateway   (na hora)
                     … 2–5 s ou 30–40 s, conforme o final do cartão …
app ◀── POST callbackUrl {chargeId, result, decidedAt} + X-Gateway-Signature ── gateway
app ──────────────────────────── 200 ───────────────────────────────────▶ gateway
```

Isso deixa a resposta assíncrona real (a aplicação nunca espera o gateway, R06) e faz a corrida entre "resposta do gateway" e "cancelamento do evento" acontecer de verdade (R11), em vez de ser simulada dentro do mesmo processo.

## Serviço `src/gateway/`

| Arquivo | Conteúdo |
|---|---|
| `rules.js` | `decide(cardNumber) → { result, minMs, maxMs }` pelos 4 últimos dígitos: `0001` → approved 2200–4400; `0002` → declined 2200–4400; `0003` → approved 33000–37000; `0004` → declined 33000–37000; qualquer outro → declined 2200–4400. As janelas sorteadas ficam dentro das faixas do brief (2–5 s e 30–40 s) com folga nas duas pontas, para que a resposta medida de ponta a ponta, com latência de rede e recarga da página, continue nelas mesmo com o temporizador alguns por cento fora do tempo real, e uma compra lenta siga pendente antes de 30 s. Mesmo com o temporizador 7% fora do tempo real, para qualquer lado, mínimo e máximo continuam nas faixas do brief, e o máximo fica a pelo menos 0,5 s do limite (ajustado depois do Fluxo do avaliador na `main`: no WSL2 o relógio monotônico andou ~6,5% adiantado e uma recusa sorteada em 31 s chegou em ~29,5 s reais). `pickDelayMs(rule, scale = 1, random = Math.random)` → `(minMs + random·(maxMs−minMs))·scale`. |
| `server.js` | `createGatewayServer({ delayScale = 1, webhookSecret, log, fetchImpl = fetch })` → `{ app, listen(port, host), close(), charges }`. |
| `main.js` | Entrada do container: lê `GATEWAY_PORT` (4000), `GATEWAY_DELAY_SCALE` (1), `GATEWAY_WEBHOOK_SECRET`; encerra limpo com SIGTERM. |
| `probe.js` | Ferramenta de verificação (roda dentro do container `app`): abre um listener temporário, pede cobranças ao gateway para os cartões passados, mede o tempo até cada webhook, confere a assinatura e imprime uma linha JSON por cartão (`{ card, accepted202Ms, result, seconds, signatureValid }`). |

Rotas do gateway:
- `POST /charges` (JSON): valida `chargeId` (string não vazia), `cardNumber` (exatamente 16 dígitos), `amountCents` (inteiro > 0) e `callbackUrl` (http/https); inválido → `422 {"error":"invalid_request"}`. Válido → `202 {"chargeId","status":"processing"}` imediatamente e agenda a decisão. **Idempotente por `chargeId`**: repetir não agenda de novo nem gera segundo resultado.
- `GET /charges/:chargeId` → estado (`processing`/`delivered`/`failed`), para diagnóstico.
- `GET /health` → `200`.

Entrega do resultado: `POST callbackUrl` com corpo `{"chargeId","result":"approved"|"declined","decidedAt"}` e cabeçalho `X-Gateway-Signature: sha256=<HMAC-SHA256 hex do corpo cru com GATEWAY_WEBHOOK_SECRET>`. Resposta não-2xx ou erro de rede → nova tentativa com espera de 1, 2, 4, 8 e 16 s (multiplicada por `min(delayScale, 1)`), até 6 tentativas; depois, `failed` no log.

`GATEWAY_DELAY_SCALE` existe só para os testes não esperarem 40 s; o padrão `1` é o modo do avaliador e segue a tabela do brief. Nenhuma chave de pagamento real existe; `GATEWAY_WEBHOOK_SECRET` é um segredo interno entre os dois containers, com padrão de desenvolvimento.

## Lado da aplicação: feature `gateway` (`src/app/features/gateway/`)

| Peça | Comportamento |
|---|---|
| `card.js` | `isValidCardNumber(value)`: `typeof value === 'string' && /^\d{16}$/.test(value)`. |
| `client.js` | `createGatewayClient({ config, log, fetchImpl })` → `ctx.gateway` com: `requestCharge({ chargeId, cardNumber, amountCents })` → `Promise<boolean>`: `POST {gatewayUrl}/charges` com `callbackUrl = config.gatewayCallbackUrl`; até 3 tentativas em erro de rede/5xx (200 ms, 500 ms, 1 s); nunca lança (loga e devolve `false`). `onResult(handler)` registra `async ({ chargeId, result }) => …`. |
| rota `POST /internal/gateway/webhook` | Lê o corpo cru (`express.raw({ type: 'application/json' })`), confere a assinatura com `timingSafeEqual` (ausente ou errada → `401 {"error":"invalid_signature"}`), valida `chargeId` e `result ∈ {approved, declined}` (senão `422`), chama cada handler em ordem com `await` e responde `200 {"ok":true}`. Handler que lança → `500` (o gateway tenta de novo; por isso handlers precisam ser idempotentes — a F04 usa `UPDATE … WHERE status = 'pending'`). |

Configuração nova em `src/config.js`: `gatewayUrl` (`GATEWAY_URL`, padrão `http://localhost:4000`), `gatewayCallbackUrl` (`GATEWAY_CALLBACK_URL`, padrão `http://localhost:3000/internal/gateway/webhook`), `gatewayWebhookSecret` (`GATEWAY_WEBHOOK_SECRET`, padrão `catraca-dev-webhook-secret`).

`docker-compose.yml`: serviço `gateway` (imagem do `app`, `command: node src/gateway/main.js`, healthcheck em `/health`, **sem porta publicada no host**); `app` ganha `GATEWAY_URL=http://gateway:4000`, `GATEWAY_CALLBACK_URL=http://app:3000/internal/gateway/webhook` e `depends_on: gateway (healthy)`.

## Testes

- `test/gateway-rules.test.js`: mapeamento dos finais; limites de `pickDelayMs` com `random` 0 e 1 para os cinco casos; escala.
- `test/gateway-service.test.js` (gateway em processo, porta efêmera): `202` em menos de 200 ms mesmo com `delayScale = 1`; webhook assinado chega com o resultado certo (escala pequena); mesmo `chargeId` duas vezes → um único webhook; callback que falha na primeira tentativa recebe a segunda; corpo inválido → `422`; um teste real com escala 1 e cartão final 0001 mede entre 2 e 5 s.
- `test/gateway-app.test.js` (aplicação + gateway em processo): webhook sem assinatura ou com assinatura errada → `401`; `requestCharge` de ponta a ponta entrega `approved` (0001) e `declined` (0002 e outro final) ao handler registrado com `onResult`; handler que lança → `500`.

Helper `test/helpers/gateway.js`: `startTestGateway({ delayScale = 0.001, webhookSecret })` e `withGateway(options)`, que devolve uma função `prepare` para `startTestApp` (sobe o gateway e ajusta `ctx.config.gatewayUrl`, `gatewayCallbackUrl` e `gatewayWebhookSecret` para a app de teste).
