// Cliente do gateway simulado, publicado em ctx.gateway (P-F03-client).
// requestCharge pede a cobrança e volta assim que o gateway aceita (202); o resultado
// chega depois pelo webhook, que chama dispatchResult, e é repassado aos handlers de onResult.

// Espera antes de cada nova tentativa em erro de rede ou 5xx.
export const REQUEST_RETRY_DELAYS_MS = [200, 500, 1000];
const REQUEST_TIMEOUT_MS = 5000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGatewayClient({ config, log, fetchImpl = fetch }) {
  const handlers = [];

  async function attempt(payload) {
    try {
      // config é lido na hora da chamada (os testes apontam a config para um gateway próprio).
      const res = await fetchImpl(`${config.gatewayUrl}/charges`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, callbackUrl: config.gatewayCallbackUrl }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      await res.arrayBuffer().catch(() => {});
      if (res.status === 202) return { ok: true };
      return { ok: false, retry: res.status >= 500, reason: `HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, retry: true, reason: err?.cause?.code ?? err?.name ?? 'erro de rede' };
    }
  }

  return {
    // Nunca lança: devolve true se o gateway aceitou a cobrança, false caso contrário.
    async requestCharge({ chargeId, cardNumber, amountCents }) {
      const payload = { chargeId, cardNumber, amountCents };
      for (let i = 0; ; i += 1) {
        const outcome = await attempt(payload);
        if (outcome.ok) return true;
        if (!outcome.retry || i >= REQUEST_RETRY_DELAYS_MS.length) {
          log.error(`gateway: cobrança ${chargeId} não foi aceita (${outcome.reason}, ${i + 1} tentativa(s))`);
          return false;
        }
        await sleep(REQUEST_RETRY_DELAYS_MS[i]);
      }
    },

    // handler: async ({ chargeId, result }) => …; result é 'approved' ou 'declined'.
    // Precisa ser idempotente: o gateway reenvia o webhook se a resposta não for 2xx.
    onResult(handler) {
      if (typeof handler !== 'function') throw new TypeError('onResult espera uma função');
      handlers.push(handler);
      return () => {
        const idx = handlers.indexOf(handler);
        if (idx >= 0) handlers.splice(idx, 1);
      };
    },

    // Usado pela rota do webhook: chama cada handler em ordem; se um lançar, propaga.
    async dispatchResult({ chargeId, result }) {
      for (const handler of [...handlers]) {
        await handler({ chargeId, result });
      }
    },
  };
}
