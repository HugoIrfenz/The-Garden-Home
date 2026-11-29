import mysql from 'mysql2/promise';

let pool: mysql.Pool | null = null;

export function getDbPool(databaseUrl: string): mysql.Pool {
  if (!pool) {
    pool = mysql.createPool({
      uri: databaseUrl,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      timezone: 'Z',
    });
  }
  return pool;
}

export async function closeDbPool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export async function checkDbHealth(databaseUrl: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const db = getDbPool(databaseUrl);
    await db.query('SELECT 1');
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Database connection failed',
    };
  }
}
