-- F02: ordem de criação determinística para "mais recentes primeiro" (listByOrganizer).
-- created_at vem do relógio do servidor (now() = início da transação) e não serve para ordenar:
-- dois INSERTs podem empatar no mesmo instante e, no Docker sobre WSL2, o relógio pode recuar
-- quando é ressincronizado com o host. Com empate, o desempate por id (aleatório) decide ao acaso;
-- com recuo, um evento mais novo fica com created_at menor. Uma sequência só cresce.
CREATE SEQUENCE events_created_seq_seq AS bigint;

ALTER TABLE events ADD COLUMN created_seq bigint;

-- Eventos que já existam recebem números na ordem em que foram criados.
UPDATE events e
   SET created_seq = o.n
  FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM events) o
 WHERE e.id = o.id;

SELECT setval('events_created_seq_seq', (SELECT coalesce(max(created_seq), 0) + 1 FROM events), false);

ALTER TABLE events
  ALTER COLUMN created_seq SET DEFAULT nextval('events_created_seq_seq'),
  ALTER COLUMN created_seq SET NOT NULL;
ALTER SEQUENCE events_created_seq_seq OWNED BY events.created_seq;

CREATE UNIQUE INDEX events_created_seq_idx ON events(created_seq);
CREATE INDEX events_organizer_created_seq_idx ON events(organizer_id, created_seq DESC);
