// HTML com escape automático: toda interpolação em html`` é escapada, exceto
// outro html`` (ou raw(), para trechos confiáveis). Arrays são concatenados.

export class SafeHtml {
  constructor(value) {
    this.value = value;
  }

  toString() {
    return this.value;
  }
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function raw(value) {
  return new SafeHtml(String(value));
}

function renderValue(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) {
    out += renderValue(values[i]) + strings[i + 1];
  }
  return new SafeHtml(out);
}

// Mensagem de feedback renderizada na própria resposta (sem flash em sessão).
export function message(text, kind = 'info') {
  if (!text) return '';
  return html`<p class="msg msg-${kind}" role="status">${text}</p>`;
}

const STYLE = `
  body { font-family: system-ui, sans-serif; margin: 0; color: #1d1d1f; background: #fafafa; }
  header { background: #222; color: #fff; padding: .75rem 1.25rem; display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
  header a, header button { color: #fff; }
  header .brand { font-weight: 700; font-size: 1.2rem; text-decoration: none; margin-right: auto; }
  header form { display: inline; }
  header button { background: none; border: 1px solid #888; border-radius: 4px; cursor: pointer; padding: .2rem .6rem; }
  main { max-width: 960px; margin: 1.5rem auto; padding: 0 1.25rem; }
  table { border-collapse: collapse; width: 100%; margin: .5rem 0 1rem; }
  th, td { border-bottom: 1px solid #ddd; padding: .4rem .5rem; text-align: left; }
  label { display: block; margin: .5rem 0 .2rem; }
  input, button, select { font: inherit; padding: .35rem .5rem; }
  .msg { padding: .6rem .8rem; border-radius: 4px; background: #eef; }
  .msg-error { background: #fdd; }
  .msg-success { background: #dfd; }
  .card { background: #fff; border: 1px solid #ddd; border-radius: 6px; padding: 1rem; margin: .75rem 0; }
  .muted { color: #666; }
  section { margin: 1.25rem 0; }
`;

function nav(user) {
  const links = [html`<a class="brand" href="/">Catraca</a>`, html`<a href="/">Vitrine</a>`];
  if (user?.role === 'participant') links.push(html`<a href="/meus-ingressos">Meus ingressos</a>`);
  if (user?.role === 'organizer') links.push(html`<a href="/organizador">Área do organizador</a>`);
  if (user) {
    links.push(html`<span>Olá, ${user.name}</span>`);
    links.push(html`<form method="post" action="/sair"><button type="submit">Sair</button></form>`);
  } else {
    links.push(html`<a href="/entrar">Entrar</a>`, html`<a href="/cadastro">Criar conta</a>`);
  }
  return links;
}

export function layout({ title, body, user }) {
  return html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Catraca</title>
<style>${raw(STYLE)}</style>
</head>
<body>
<header>${nav(user)}</header>
<main>
<h1>${title}</h1>
${body}
</main>
</body>
</html>`;
}

export function sendPage(res, { title, body, status = 200 }) {
  res.status(status).type('html').send(layout({ title, body, user: res.locals.user ?? null }).toString());
}
