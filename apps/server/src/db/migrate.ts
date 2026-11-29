import fs from 'node:fs/promises';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { getRepoRoot, loadEnv } from '../config/env.js';

export async function runMigrations(databaseUrl: string): Promise<string[]> {
  const migrationsDir = path.join(getRepoRoot(), 'db', 'migrations');
  const files = (await fs.readdir(migrationsDir))
    .filter((name) => name.endsWith('.sql'))
    .sort();

  const conn = await mysql.createConnection({
    uri: databaseUrl,
    multipleStatements: true,
    timezone: 'Z',
  });

  const applied: string[] = [];

  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(64) PRIMARY KEY,
        applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      'SELECT version FROM schema_migrations'
    );
    const existing = new Set(rows.map((r) => String(r.version)));

    for (const file of files) {
      if (existing.has(file)) continue;
      const sql = await fs.readFile(path.join(migrationsDir, file), 'utf8');
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (version) VALUES (?)', [file]);
      applied.push(file);
    }
  } finally {
    await conn.end();
  }

  return applied;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('migrate.ts')) {
  const env = loadEnv();
  runMigrations(env.DATABASE_URL)
    .then((applied) => {
      if (applied.length === 0) {
        console.log('Migrations up to date.');
      } else {
        console.log('Applied migrations:', applied.join(', '));
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('Migration failed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
