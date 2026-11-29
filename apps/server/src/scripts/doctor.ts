import { checkDbHealth, closeDbPool, getDbPool } from '../db/pool.js';
import { loadEnv } from '../config/env.js';

async function main(): Promise<void> {
  const env = loadEnv();
  console.log('Garden House Doctor');
  console.log('-------------------');
  console.log(`Node: ${process.version}`);
  console.log(`Server target: http://${env.HOST}:${env.PORT}`);
  console.log(`Web origin: ${env.WEB_ORIGIN}`);
  console.log(`AI provider: ${env.AI_PROVIDER} (paid enabled: ${env.AI_ENABLED})`);

  const db = await checkDbHealth(env.DATABASE_URL);
  if (!db.ok) {
    console.log(`MySQL: FAILED (${db.error})`);
    process.exit(1);
  }
  console.log('MySQL: OK');

  const pool = getDbPool(env.DATABASE_URL);
  const [migRows] = await pool.query('SELECT COUNT(*) AS cnt FROM schema_migrations');
  const [worldRows] = await pool.query('SELECT COUNT(*) AS cnt FROM worlds');
  const [agentRows] = await pool.query('SELECT COUNT(*) AS cnt FROM agent_profiles');

  console.log(`Migrations applied: ${(migRows as Array<{ cnt: number }>)[0]?.cnt ?? 0}`);
  console.log(`Worlds seeded: ${(worldRows as Array<{ cnt: number }>)[0]?.cnt ?? 0}`);
  console.log(`Agent profiles seeded: ${(agentRows as Array<{ cnt: number }>)[0]?.cnt ?? 0}`);

  await closeDbPool();
}

main().catch(async (err) => {
  console.error('Doctor failed:', err instanceof Error ? err.message : err);
  await closeDbPool();
  process.exit(1);
});
