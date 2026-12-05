// Regras do gateway simulado (brief): a decisão e o prazo dependem dos 4 últimos
// dígitos do cartão. O atraso real é sorteado entre minMs e maxMs.

const RULES = {
  '0001': { result: 'approved', minMs: 2000, maxMs: 5000 },
  '0002': { result: 'declined', minMs: 2000, maxMs: 5000 },
  '0003': { result: 'approved', minMs: 30000, maxMs: 40000 },
  '0004': { result: 'declined', minMs: 30000, maxMs: 40000 },
};

const DEFAULT_RULE = { result: 'declined', minMs: 2000, maxMs: 5000 };

export function decide(cardNumber) {
  const last4 = String(cardNumber).slice(-4);
  return { ...(RULES[last4] ?? DEFAULT_RULE) };
}

// scale existe só para os testes não esperarem 40 s; o padrão 1 segue a tabela do brief.
export function pickDelayMs(rule, scale = 1, random = Math.random) {
  return (rule.minMs + random() * (rule.maxMs - rule.minMs)) * scale;
}
