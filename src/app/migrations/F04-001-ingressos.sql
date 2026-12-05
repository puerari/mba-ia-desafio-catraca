-- F04: ingressos. Um ingresso por compra; nasce 'pending' e já ocupa vaga (R05, R06).
-- Ocupadas = pending + confirmed. A garantia de R07 (lotação nunca estoura) vem da trava
-- da linha do evento (SELECT … FOR UPDATE) na transação da compra, não desta tabela.
CREATE TABLE tickets (
  id             text PRIMARY KEY,                       -- tkt_xxxxxxxxxxxx
  event_id       text NOT NULL REFERENCES events(id),
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9]{8}$'),
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','confirmed','declined','cancelled','refunded')),
  channel        text NOT NULL CHECK (channel IN ('storefront','partner')),
  user_id        text REFERENCES users(id),              -- null nas compras da API
  buyer_email    text NOT NULL,
  price_cents    integer NOT NULL CHECK (price_cents > 0), -- preço vigente na compra (R03, R12)
  card_last4     text NOT NULL,                          -- nunca o número inteiro
  checked_in_at  timestamptz,                            -- check-in não é status (F06)
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  -- Ordem de criação independente do relógio (mesma lição da F02-002): "mais recentes
  -- primeiro" em listByUser ordena por esta sequência, não por created_at.
  created_seq    bigint GENERATED ALWAYS AS IDENTITY UNIQUE
);
CREATE INDEX tickets_event_status_idx ON tickets(event_id, status);
CREATE INDEX tickets_user_idx ON tickets(user_id);
