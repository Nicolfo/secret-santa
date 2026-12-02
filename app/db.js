// Postgres access. The app only needs `query(text, params) -> { rows, rowCount }`,
// so tests can plug in an in-process Postgres instead of a real server.
import pg from 'pg';

export function connect(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 5 });
  // Without this handler an idle connection dropped by the server would crash the process.
  pool.on('error', (err) => console.error('connessione al database persa:', err.message));
  return {
    query: (text, params) => pool.query(text, params),
    close: () => pool.end(),
  };
}
