// Features na ordem das waves do PRD. createApp chama register() de cada uma nesta ordem;
// uma feature pode consumir o que as anteriores publicaram em ctx.
import accounts from './accounts/index.js';
import cancellation from './cancellation/index.js';
import checkinDashboard from './checkin-dashboard/index.js';
import events from './events/index.js';
import gateway from './gateway/index.js';
import partnerApi from './partner-api/index.js';
import storefrontBase from './storefront-base/index.js';
import tickets from './tickets/index.js';

export default [
  accounts, // F01
  storefrontBase, // F01
  events, // F02 (W2)
  gateway, // F03 (W2)
  tickets, // F04 (W3): depois de events e gateway, que ela consome
  partnerApi, // F05 (W4): depois de events e tickets, que ela consome
  checkinDashboard, // F06 (W4): depois de tickets, que ela consome
  cancellation, // F07 (W5): por último; consome events, gateway, tickets, partner-api e checkin-dashboard
];
