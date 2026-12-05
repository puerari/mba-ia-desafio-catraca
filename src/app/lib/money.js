// Dinheiro sempre em centavos (inteiro). Entrada aceita "150", "150,00", "150.5",
// "1.500,00" e "R$ 150,00"; saída sempre "R$ 1.500,00" (espaço comum, não NBSP).

function toCents(intPart, fracPart = '') {
  const frac = (fracPart + '00').slice(0, 2);
  return Number.parseInt(intPart, 10) * 100 + Number.parseInt(frac, 10);
}

export function parsePriceToCents(input) {
  if (input === null || input === undefined) return null;
  const s = String(input).replace(/R\$/i, '').replace(/\s+/g, '');
  if (s === '') return null;
  let m;
  if (s.includes(',')) {
    m = /^(\d{1,3}(?:\.\d{3})+|\d+),(\d{1,2})$/.exec(s);
    if (!m) return null;
    return toCents(m[1].replace(/\./g, ''), m[2]);
  }
  if ((m = /^(\d+)\.(\d{1,2})$/.exec(s))) return toCents(m[1], m[2]);
  if ((m = /^(\d{1,3}(?:\.\d{3})+)$/.exec(s))) return toCents(m[1].replace(/\./g, ''));
  if ((m = /^(\d+)$/.exec(s))) return toCents(m[1]);
  return null;
}

export function formatBRL(cents) {
  const value = Number(cents) || 0;
  const negative = value < 0;
  const abs = Math.abs(Math.round(value));
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centavos = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}R$ ${reais},${centavos}`;
}

// Valor para pré-preencher um campo de preço: 15000 → "150,00".
export function centsToInput(cents) {
  return formatBRL(cents).replace('R$ ', '').replace(/\./g, '');
}
