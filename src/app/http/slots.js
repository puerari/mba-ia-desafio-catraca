import { raw } from './html.js';

// Pontos de extensão de página. Uma feature dona de uma página renderiza um slot;
// as features seguintes acrescentam seções nele sem editar o código da dona.
//   ctx.ui.add('management', { id: 'checkin', order: 20, render: async ({ event, req }) => html`…` })
//   await ctx.ui.render('management', { event, req })
export function createSlots() {
  const slots = new Map();

  function add(slot, { id, order = 100, render }) {
    if (typeof render !== 'function') throw new Error(`seção ${id} do slot ${slot} sem render`);
    const list = slots.get(slot) ?? [];
    if (list.some((s) => s.id === id)) throw new Error(`seção ${id} já registrada no slot ${slot}`);
    list.push({ id, order, render });
    list.sort((a, b) => a.order - b.order);
    slots.set(slot, list);
  }

  function count(slot) {
    return slots.get(slot)?.length ?? 0;
  }

  async function render(slot, args) {
    const parts = [];
    for (const section of slots.get(slot) ?? []) {
      const out = await section.render(args);
      if (out) parts.push(String(out));
    }
    return raw(parts.join('\n'));
  }

  return { add, count, render };
}
