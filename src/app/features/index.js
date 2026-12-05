// Features na ordem das waves do PRD. createApp chama register() de cada uma nesta ordem;
// uma feature pode consumir o que as anteriores publicaram em ctx.
import accounts from './accounts/index.js';
import events from './events/index.js';
import gateway from './gateway/index.js';
import storefrontBase from './storefront-base/index.js';

export default [
  accounts, // F01
  storefrontBase, // F01
  events, // F02 (W2)
  gateway, // F03 (W2)
];
