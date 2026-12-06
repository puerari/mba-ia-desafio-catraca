// Regras do gateway simulado (brief): a decisão e o prazo dependem dos 4 últimos
// dígitos do cartão. O atraso real é sorteado entre minMs e maxMs.
// As janelas ficam DENTRO das faixas do brief (2–5 s e 30–40 s) com folga nas duas
// pontas: a resposta medida de ponta a ponta (cobrança → webhook → página) inclui
// latência e precisa continuar dentro da faixa, e o temporizador (relógio monotônico)
// pode andar alguns por cento fora do tempo real (medido ~6,5% adiantado no WSL2).
// Mesmo com 7% de deriva para qualquer lado, mínimo e máximo continuam nas faixas; o
// máximo fica ao menos 0,5 s abaixo do limite; uma compra lenta segue pendente antes de 30 s.

const RULES = {
  '0001': { result: 'approved', minMs: 2200, maxMs: 4400 },
  '0002': { result: 'declined', minMs: 2200, maxMs: 4400 },
  '0003': { result: 'approved', minMs: 33000, maxMs: 37000 },
  '0004': { result: 'declined', minMs: 33000, maxMs: 37000 },
};

const DEFAULT_RULE = { result: 'declined', minMs: 2200, maxMs: 4400 };

export function decide(cardNumber) {
  const last4 = String(cardNumber).slice(-4);
  return { ...(RULES[last4] ?? DEFAULT_RULE) };
}

// scale existe só para os testes não esperarem 40 s; o padrão 1 segue a tabela do brief.
export function pickDelayMs(rule, scale = 1, random = Math.random) {
  return (rule.minMs + random() * (rule.maxMs - rule.minMs)) * scale;
}
