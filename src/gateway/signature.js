import { createHmac, timingSafeEqual } from 'node:crypto';

// Assinatura do webhook (contrato entre o gateway e quem recebe o resultado):
// X-Gateway-Signature: sha256=<HMAC-SHA256 hex do corpo cru com o segredo compartilhado>.
// O gateway assina; a aplicação e o probe conferem.

export const SIGNATURE_HEADER = 'x-gateway-signature';

export function signBody(rawBody, secret) {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

export function isValidSignature(rawBody, header, secret) {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = Buffer.from(signBody(rawBody, secret));
  const received = Buffer.from(header);
  // timingSafeEqual exige o mesmo tamanho; tamanhos diferentes já são assinatura errada.
  return expected.length === received.length && timingSafeEqual(expected, received);
}
