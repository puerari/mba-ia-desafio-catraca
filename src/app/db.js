import pg from 'pg';

// COUNT(*) e SUM() de inteiros chegam como bigint (OID 20); os volumes do produto
// cabem com folga em Number, então convertemos para não espalhar strings pelo código.
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));

export function createDb({ databaseUrl, max = 20 }) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max });

  async function query(text, params = []) {
    return pool.query(text, params);
  }

  // Transação: todas as consultas de fn usam o mesmo client (exigência do node-postgres).
  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // conexão já quebrada: o erro original é o que importa
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async function close() {
    await pool.end();
  }

  return { pool, query, tx, close };
}
