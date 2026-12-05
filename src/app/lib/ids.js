import { randomBytes, randomInt } from 'node:crypto';

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

// IDs públicos são strings com prefixo: usr_…, evt_…, tkt_… (o brief deixa o formato livre).
export function newId(prefix, length = 12) {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += BASE36[bytes[i] % 36];
  return `${prefix}_${out}`;
}

// Alfabeto dos códigos de ingresso: maiúsculas e dígitos sem caracteres ambíguos
// (sem I, L, O, 0, 1) e sem Z, para que um código como ZZZZZZZZ nunca seja válido.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXY23456789';

export function randomCode(length = 8) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}
