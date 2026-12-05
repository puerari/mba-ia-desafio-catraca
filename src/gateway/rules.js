// Regras do gateway simulado (brief): a decisão e o prazo dependem dos 4 últimos
// dígitos do cartão. O atraso real é sorteado entre minMs e maxMs.
// As janelas ficam DENTRO das faixas do brief (2–5 s e 30–40 s) com folga: a resposta
// medida de ponta a ponta (cobrança → webhook → página) inclui latência e precisa
// continuar dentro da faixa; e uma compra lenta segue pendente antes de 30 s.

const RULES = {
  '0001': { result: 'approved', minMs: 2000, maxMs: 4500 },
  '0002': { result: 'declined', minMs: 2000, maxMs: 4500 },
  '0003': { result: 'approved', minMs: 31000, maxMs: 39000 },
  '0004': { result: 'declined', minMs: 31000, maxMs: 39000 },
};

const DEFAULT_RULE = { result: 'declined', minMs: 2000, maxMs: 4500 };

export function decide(cardNumber) {
  const last4 = String(cardNumber).slice(-4);
  return { ...(RULES[last4] ?? DEFAULT_RULE) };
}

// scale existe só para os testes não esperarem 40 s; o padrão 1 segue a tabela do brief.
export function pickDelayMs(rule, scale = 1, random = Math.random) {
  return (rule.minMs + random() * (rule.maxMs - rule.minMs)) * scale;
}
