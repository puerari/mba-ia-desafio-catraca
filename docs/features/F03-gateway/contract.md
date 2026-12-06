# Contrato F03 — Gateway de pagamento simulado

## Pré-requisitos de ambiente

- Os da F01. Clone limpo do commit avaliado; `./scripts/up.sh`; `WEB=http://localhost:3000`.
- Nenhuma variável de ambiente definida (modo padrão, `GATEWAY_DELAY_SCALE` não definido = 1).

## Itens verificáveis

| ID | Item | Como verificar | Esperado |
|---|---|---|---|
| C-F03-01 | O harness da F01 sobe o gateway (CX-02) | `./scripts/up.sh; docker compose ps --format '{{.Service}} {{.Health}}'` | `up.sh` termina com 0; `gateway healthy` e `app healthy` |
| C-F03-02 | Gateway sem porta publicada no host | `docker compose port gateway 4000` | sem mapeamento (erro/vazio); só a porta do app é publicada |
| C-F03-03 | Decisão e prazo por final de cartão (escala 1) | `docker compose exec -T app node src/gateway/probe.js 4000000000000001 4000000000000002 4000000000000003 4000000000000004 4000000000009999` (leva ~40 s) | uma linha por cartão: 0001 `approved` com `seconds` entre 2 e 5; 0002 `declined` entre 2 e 5; 0003 `approved` entre 30 e 40; 0004 `declined` entre 30 e 40; 9999 `declined` entre 2 e 5; todas com `signatureValid: true` |
| C-F03-04 | Cobrança aceita na hora (R06) | mesma saída de C-F03-03 | `accepted202Ms` < 500 em todas as linhas |
| C-F03-05 | Webhook exige assinatura (CX-02) | `curl -s -w ' %{http_code}' -X POST -H 'Content-Type: application/json' -d '{"chargeId":"x","result":"approved"}' $WEB/internal/gateway/webhook` e de novo com `-H 'X-Gateway-Signature: sha256=00'` | `{"error":"invalid_signature"} 401` nos dois casos |
| C-F03-06 | Idempotência e novas tentativas | saída de `./scripts/gates.sh`, testes de `test/gateway-service.test.js` | passam os testes "mesmo chargeId duas vezes gera um único webhook" e "callback que falha recebe nova tentativa" |
| C-F03-07 | Validação da cobrança no gateway | `docker compose exec -T app node -e "fetch('http://gateway:4000/charges',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chargeId:'c1',cardNumber:'123',amountCents:100,callbackUrl:'http://app:3000/x'})}).then(async r=>console.log(r.status, await r.text()))"` | `422 {"error":"invalid_request"}` |
| C-F03-08 | Sem chave de pagamento real | `docker compose config \| grep -iE 'key\|token\|secret'` e leitura de `src/config.js` | nenhuma chave de pagamento; só `GATEWAY_WEBHOOK_SECRET` (segredo interno com padrão de desenvolvimento) e, a partir da F05, `PARTNER_API_KEY` (chave de entrada da API de parceiros, não de pagamento) |
| C-F03-09 | `isValidCardNumber` só aceita 16 dígitos | saída de `./scripts/gates.sh` (teste do cartão) | aceita `4000000000000001`; recusa `123`, `40000000000000011`, `400000000000000a`, número (não string), vazio |
| C-F03-10 | Resultado chega aos handlers da aplicação | saída de `./scripts/gates.sh`, `test/gateway-app.test.js` | `requestCharge` de ponta a ponta entrega `approved` (0001) e `declined` (0002, outro final) ao handler de `onResult`; webhook com assinatura errada → 401; handler que lança → 500 |
| C-F03-11 | Gates | `./scripts/gates.sh; echo $?` | código 0 |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| CA-F03-01 | C-F03-03 |
| CA-F03-02 | C-F03-04, C-F03-10 |
| CA-F03-03 | C-F03-05, C-F03-06, C-F03-10 |
| CA-F03-04 | C-F03-08, C-F03-09, C-F03-07 |
| CX-02 (F03→F01) | C-F03-01, C-F03-02, C-F03-05 |
