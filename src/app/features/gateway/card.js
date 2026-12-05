// Número de cartão aceito pelo Catraca: string com exatamente 16 dígitos (P-F03-card).
export function isValidCardNumber(value) {
  return typeof value === 'string' && /^\d{16}$/.test(value);
}
