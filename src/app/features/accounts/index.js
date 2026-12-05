import { requireOrganizer } from '../../http/auth.js';
import { html, message, sendPage } from '../../http/html.js';
import { newId } from '../../lib/ids.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { field, isValidEmail, normalizeEmail } from '../../lib/validation.js';

// Só caminhos locais: evita redirecionamento aberto via ?next=//outro-site.
function safeNext(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : null;
}

function signupForm({ name = '', email = '' } = {}) {
  return html`<form method="post" action="/cadastro" class="card">
  <label for="name">Nome</label><input id="name" name="name" value="${name}" required>
  <label for="email">E-mail</label><input id="email" name="email" type="email" value="${email}" required>
  <label for="password">Senha (mínimo 6 caracteres)</label><input id="password" name="password" type="password" required>
  <p><button type="submit">Criar conta</button></p>
</form>
<p class="muted">Já tem conta? <a href="/entrar">Entrar</a></p>`;
}

function loginForm({ email = '', next = '' } = {}) {
  return html`<form method="post" action="/entrar" class="card">
  <input type="hidden" name="next" value="${next}">
  <label for="email">E-mail</label><input id="email" name="email" type="email" value="${email}" required>
  <label for="password">Senha</label><input id="password" name="password" type="password" required>
  <p><button type="submit">Entrar</button></p>
</form>
<p class="muted">Ainda não tem conta? <a href="/cadastro">Criar conta de participante</a></p>`;
}

export default {
  id: 'F01',
  name: 'accounts',
  register({ app, ctx }) {
    app.get('/cadastro', (req, res) => {
      sendPage(res, { title: 'Criar conta', body: signupForm() });
    });

    app.post('/cadastro', async (req, res) => {
      const name = field(req.body, 'name');
      const email = normalizeEmail(field(req.body, 'email'));
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const errors = [];
      if (!name) errors.push('Informe o nome.');
      if (!isValidEmail(email)) errors.push('Informe um e-mail válido.');
      if (password.length < 6) errors.push('A senha precisa ter pelo menos 6 caracteres.');

      let userId = null;
      if (errors.length === 0) {
        userId = newId('usr');
        const { rowCount } = await ctx.db.query(
          `INSERT INTO users(id, name, email, password_hash, role)
           VALUES ($1, $2, $3, $4, 'participant')
           ON CONFLICT (email) DO NOTHING`,
          [userId, name, email, await hashPassword(password)],
        );
        if (rowCount === 0) errors.push('E-mail já cadastrado.');
      }

      if (errors.length > 0) {
        return sendPage(res, {
          status: 422,
          title: 'Criar conta',
          body: html`${errors.map((e) => message(e, 'error'))}${signupForm({ name, email })}`,
        });
      }
      await ctx.auth.startSession(res, userId);
      res.redirect(303, '/');
    });

    app.get('/entrar', (req, res) => {
      const next = safeNext(req.query.next) ?? '';
      sendPage(res, { title: 'Entrar', body: loginForm({ next }) });
    });

    app.post('/entrar', async (req, res) => {
      const email = normalizeEmail(field(req.body, 'email'));
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const next = safeNext(field(req.body, 'next'));
      const { rows } = await ctx.db.query('SELECT id, role, password_hash FROM users WHERE email = $1', [email]);
      const user = rows[0];
      if (!user || !(await verifyPassword(password, user.password_hash))) {
        return sendPage(res, {
          status: 401,
          title: 'Entrar',
          body: html`${message('E-mail ou senha inválidos.', 'error')}${loginForm({ email, next: next ?? '' })}`,
        });
      }
      await ctx.auth.startSession(res, user.id);
      res.redirect(303, next ?? (user.role === 'organizer' ? '/organizador' : '/'));
    });

    app.post('/sair', async (req, res) => {
      await ctx.auth.endSession(req, res);
      res.redirect(303, '/');
    });

    // Página inicial da área de organizador. A F02 acrescenta a lista de eventos pelo slot.
    app.get('/organizador', requireOrganizer, async (req, res) => {
      const sections = await ctx.ui.render('organizerHome', { req, user: req.user });
      sendPage(res, {
        title: 'Área do organizador',
        body: html`<p>Organizador: <strong>${req.user.name}</strong></p>${sections}`,
      });
    });
  },
};
