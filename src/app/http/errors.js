import { html, sendPage } from './html.js';

export class HttpError extends Error {
  constructor(status, message, { title } = {}) {
    super(message);
    this.status = status;
    this.title = title ?? defaultTitle(status);
  }
}

function defaultTitle(status) {
  if (status === 403) return 'Acesso negado';
  if (status === 404) return 'Página não encontrada';
  return 'Erro';
}

function wantsJson(req) {
  return req.path.startsWith('/api/') || req.path.startsWith('/internal/');
}

// 404 genérico. Não repete nada da URL nem consulta dados: quem acessa um recurso
// alheio recebe exatamente esta página (R13).
export function notFoundHandler(req, res) {
  if (wantsJson(req)) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  sendPage(res, {
    status: 404,
    title: 'Página não encontrada',
    body: html`<p>O endereço não existe ou você não tem acesso a ele.</p><p><a href="/">Voltar para a vitrine</a></p>`,
  });
}

export function createErrorHandler(log) {
  // Express reconhece o handler de erro pela aridade 4.
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(err, req, res, next) {
    const status = err instanceof HttpError ? err.status : err.status && err.status < 500 ? err.status : 500;
    if (status >= 500) log.error('erro não tratado', req.method, req.originalUrl, err);
    if (res.headersSent) return;
    if (wantsJson(req)) {
      res.status(status).json({ error: status >= 500 ? 'internal_error' : 'bad_request' });
      return;
    }
    const title = err instanceof HttpError ? err.title : status >= 500 ? 'Erro interno' : 'Requisição inválida';
    const text = err instanceof HttpError ? err.message : status >= 500 ? 'Algo deu errado. Tente de novo.' : 'Requisição inválida.';
    sendPage(res, { status, title, body: html`<p>${text}</p><p><a href="/">Voltar para a vitrine</a></p>` });
  };
}
