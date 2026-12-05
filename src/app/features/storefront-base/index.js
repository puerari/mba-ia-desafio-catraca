import { html, sendPage } from '../../http/html.js';

// Vitrine em "/". A F01 só desenha a página; a F02 acrescenta a lista de eventos
// à venda pelo slot 'storefront'.
export default {
  id: 'F01',
  name: 'storefront-base',
  register({ app, ctx }) {
    app.get('/', async (req, res) => {
      const body =
        ctx.ui.count('storefront') > 0
          ? await ctx.ui.render('storefront', { req })
          : html`<p class="muted">Nenhum evento à venda no momento.</p>`;
      sendPage(res, { title: 'Vitrine', body });
    });
  },
};
