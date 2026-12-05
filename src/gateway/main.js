import { loadGatewayConfig } from '../config.js';
import { createGatewayServer } from './server.js';

// Entrada do container `gateway`: mesma imagem da aplicação, outro comando.
const config = loadGatewayConfig();

const log = {
  info: (...args) => console.log(new Date().toISOString(), ...args),
  error: (...args) => console.error(new Date().toISOString(), ...args),
};

const gateway = createGatewayServer({ delayScale: config.delayScale, webhookSecret: config.webhookSecret, log });
await gateway.listen(config.port, '0.0.0.0');
log.info(`gateway simulado ouvindo na porta ${config.port} (GATEWAY_DELAY_SCALE=${config.delayScale})`);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  log.info(`gateway: ${signal} recebido, encerrando`);
  await gateway.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
