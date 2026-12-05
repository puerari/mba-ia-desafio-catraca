import { createHash, randomBytes } from 'node:crypto';
import { html, sendPage } from './html.js';

export const SESSION_COOKIE = 'catraca_sid';

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

// Sessões ficam no banco; o cookie carrega só um token aleatório, e a base guarda o hash.
export function createSessionStore(db, { days = 7 } = {}) {
  return {
    days,
    async create(userId) {
      const token = randomBytes(32).toString('base64url');
      await db.query(
        `INSERT INTO sessions(token_hash, user_id, expires_at)
         VALUES ($1, $2, now() + make_interval(days => $3))`,
        [hashToken(token), userId, days],
      );
      return token;
    },
    async findUser(token) {
      if (!token) return null;
      const { rows } = await db.query(
        `SELECT u.id, u.name, u.email, u.role
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      return rows[0] ?? null;
    },
    async destroy(token) {
      if (!token) return;
      await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    },
  };
}

export function createAuth(sessions) {
  async function loadUser(req, res, next) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    req.sessionToken = token ?? null;
    req.user = await sessions.findUser(token);
    res.locals.user = req.user;
    next();
  }

  async function startSession(res, userId) {
    const token = await sessions.create(userId);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: sessions.days * 24 * 60 * 60 * 1000,
    });
  }

  async function endSession(req, res) {
    await sessions.destroy(req.sessionToken);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  return { loadUser, startSession, endSession, sessions };
}

function redirectToLogin(req, res) {
  res.redirect(303, `/entrar?next=${encodeURIComponent(req.originalUrl)}`);
}

export function requireLogin(req, res, next) {
  if (!req.user) return redirectToLogin(req, res);
  next();
}

// Área de organizador (R13): visitante vai ao login; participante recebe 403 sem nenhum dado.
export function requireOrganizer(req, res, next) {
  if (!req.user) return redirectToLogin(req, res);
  if (req.user.role !== 'organizer') {
    return sendPage(res, {
      status: 403,
      title: 'Acesso negado',
      body: html`<p>Acesso restrito a organizadores.</p><p><a href="/">Voltar para a vitrine</a></p>`,
    });
  }
  next();
}

export function requireParticipant(req, res, next) {
  if (!req.user) return redirectToLogin(req, res);
  if (req.user.role !== 'participant') {
    return sendPage(res, {
      status: 403,
      title: 'Acesso negado',
      body: html`<p>Compra disponível apenas para participantes.</p><p><a href="/">Voltar para a vitrine</a></p>`,
    });
  }
  next();
}
