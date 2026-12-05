// O produto usa um fuso fixo: America/Sao_Paulo, UTC-03:00 (sem horário de verão desde 2019).
// Datas são guardadas como timestamptz e convertidas aqui, sem depender do TZ do processo.

export const APP_UTC_OFFSET = '-03:00';
const OFFSET_MS = -3 * 60 * 60 * 1000;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const ISO_WITH_ZONE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

// "2027-01-05T21:00" (campo datetime-local) → Date no fuso do produto.
// Também aceita ISO com fuso explícito. Devolve null se inválido.
export function parseLocalDateTime(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  let date;
  const m = LOCAL_RE.exec(s);
  if (m) {
    const [, y, mo, d, h, mi, sec = '00'] = m;
    date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}${APP_UTC_OFFSET}`);
    // Rejeita datas que o Date "corrige" (ex.: 2027-02-30).
    if (Number.isNaN(date.getTime()) || toLocalInputValue(date) !== `${y}-${mo}-${d}T${h}:${mi}`) return null;
    return date;
  }
  if (ISO_WITH_ZONE_RE.test(s)) {
    date = new Date(s);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function shifted(date) {
  return new Date(new Date(date).getTime() + OFFSET_MS).toISOString();
}

// Date → "2027-01-05T21:00:00-03:00" (formato do startsAt da API de parceiros).
export function toIsoWithOffset(date) {
  return `${shifted(date).slice(0, 19)}${APP_UTC_OFFSET}`;
}

// Date → "2027-01-05T21:00" (valor de um input datetime-local).
export function toLocalInputValue(date) {
  return shifted(date).slice(0, 16);
}

// Date → "05/01/2027 21:00" (exibição).
export function formatDateTimeBR(date) {
  const s = shifted(date);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
}
