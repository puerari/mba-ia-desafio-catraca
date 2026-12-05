// Navegador mínimo para testes: fetch com cookie jar, sem seguir redirecionamentos
// (os testes conferem o 303 e o Location).

function parseSetCookie(line) {
  const [pair, ...attrs] = line.split(';');
  const idx = pair.indexOf('=');
  const name = pair.slice(0, idx).trim();
  const value = pair.slice(idx + 1).trim();
  let expired = value === '';
  for (const attr of attrs) {
    const [k, v] = attr.trim().split('=');
    if (/^max-age$/i.test(k) && Number(v) <= 0) expired = true;
    if (/^expires$/i.test(k) && new Date(v).getTime() <= Date.now()) expired = true;
  }
  return { name, value, expired };
}

export function createBrowser(baseUrl) {
  const jar = new Map();

  function cookieHeader() {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async function request(method, path, { form, json, headers = {} } = {}) {
    const init = { method, redirect: 'manual', headers: { ...headers } };
    if (jar.size > 0) init.headers.cookie = cookieHeader();
    if (form) {
      init.headers['content-type'] = 'application/x-www-form-urlencoded';
      init.body = new URLSearchParams(form).toString();
    } else if (json !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = typeof json === 'string' ? json : JSON.stringify(json);
    }
    const res = await fetch(baseUrl + path, init);
    for (const line of res.headers.getSetCookie()) {
      const c = parseSetCookie(line);
      if (c.expired) jar.delete(c.name);
      else jar.set(c.name, c.value);
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, location: res.headers.get('location') };
  }

  const get = (path, opts) => request('GET', path, opts);
  const postForm = (path, form = {}, opts = {}) => request('POST', path, { ...opts, form });

  async function login(email, password = 'catraca123') {
    const res = await postForm('/entrar', { email, password });
    if (res.status !== 303) throw new Error(`login de ${email} falhou: ${res.status}`);
    return res;
  }

  const logout = () => postForm('/sair');

  return { request, get, postForm, login, logout, jar };
}

// Texto visível de um HTML (sem tags, entidades decodificadas, espaços colapsados).
export function textOf(htmlText) {
  return htmlText
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export const SEED = {
  orgA: 'organizador.a@catraca.dev',
  orgB: 'organizador.b@catraca.dev',
  participant: 'participante@catraca.dev',
  password: 'catraca123',
};
