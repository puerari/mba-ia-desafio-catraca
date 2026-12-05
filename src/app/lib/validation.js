const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value);
}

export function normalizeEmail(value) {
  return String(value ?? '').trim().toLowerCase();
}

// Campo de formulário como string aparada ('' se ausente).
export function field(body, name) {
  const value = body?.[name];
  return typeof value === 'string' ? value.trim() : '';
}
