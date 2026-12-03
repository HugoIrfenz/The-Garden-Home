import http from 'node:http';
import cors from 'cors';
import express from 'express';
import {
  DEFAULT_AGENT_PROFILES,
  DEFAULT_EVENT_RULES,
  GARDEN_HOME_V1,
} from '@garden-house/presets';
import { createApiRouter } from './api/router.js';
import { loadEnv, type AppEnv } from './config/env.js';
import { checkDbHealth, closeDbPool, getDbPool } from './db/pool.js';
import {
  InMemoryPersistence,
  MySqlPersistence,
  type SimulationPersistence,
} from './db/repositories.js';
import { attachRealtimeGateway } from './realtime/gateway.js';
import { BudgetGuard } from './simulation/decision/budget.js';
import { OpenAIDecisionProvider } from './simulation/decision/providers.js';
import { SimulationRuntime } from './simulation/runtime.js';

export function createExpressApp(params: {
  runtime: SimulationRuntime;
  persistence: SimulationPersistence;
  env: AppEnv;
  checkReady: () => Promise<{ ok: boolean; error?: string }>;
}): express.Express {
  const app = express();
  app.use(
    cors({
      origin: params.env.WEB_ORIGIN,
      credentials: false,
    })
  );
  app.use(express.json({ limit: '28mb' }));
  app.use(
    createApiRouter({
      runtime: params.runtime,
      persistence: params.persistence,
      checkReady: params.checkReady,
      providerConfig: {
        aiProvider: params.env.AI_PROVIDER,
        aiEnabled: params.env.AI_ENABLED,
      },
    })
  );
  return app;
}

async function start(): Promise<void> {
  const env = loadEnv();
  let persistence: SimulationPersistence;
  let usingMemory = env.PERSISTENCE === 'memory';

  if (!usingMemory) {
    const dbHealth = await checkDbHealth(env.DATABASE_URL);
    if (!dbHealth.ok) {
      console.error(
        `Database connection failed (${dbHealth.error}). Start MySQL with "docker compose up -d db" or set PERSISTENCE=memory in .env for ephemeral dev mode.`
      );
      process.exit(1);
    }
    const dbPool = getDbPool(env.DATABASE_URL);
    persistence = new MySqlPersistence(dbPool);
  } else {
    console.warn('Starting in PERSISTENCE=memory dev mode (no MySQL durability).');
    persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
  }

  const worldConfig = (await persistence.loadWorldConfig('garden_home_v1')) ?? GARDEN_HOME_V1;
  console.log(`Loaded world ${worldConfig.id} with ${worldConfig.entities.length} entities.`);
  const dbProfiles = await persistence.loadAgentProfiles();
  const profiles = dbProfiles.length > 0 ? dbProfiles : DEFAULT_AGENT_PROFILES;
  const dbRules = await persistence.listRules(worldConfig.id);
  const rules = dbRules.length > 0 ? dbRules : DEFAULT_EVENT_RULES;

  const openAiProvider =
    env.AI_ENABLED && env.OPENAI_API_KEY
      ? new OpenAIDecisionProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL)
      : null;

  const budgetGuard = new BudgetGuard({
    paidAiEnabled: env.AI_ENABLED && Boolean(env.OPENAI_API_KEY),
    provider: env.AI_PROVIDER,
    model: env.OPENAI_MODEL,
    maxCallsPerRun: env.AI_MAX_CALLS_PER_RUN,
    runBudgetMicroUsd: Math.round(env.AI_RUN_BUDGET_USD * 1_000_000),
    totalBudgetMicroUsd: Math.round(env.AI_TOTAL_DEV_BUDGET_USD * 1_000_000),
    estimatedCallMicroUsd: 1_500,
  });

  const runtime = new SimulationRuntime(worldConfig, profiles, persistence, 42, {
    openAiProvider,
    budgetGuard,
    maxConcurrency: env.AI_MAX_CONCURRENCY,
    requestTimeoutMs: env.AI_REQUEST_TIMEOUT_MS,
    initialRules: rules,
  });
  await runtime.initialize();
  runtime.startLoop();

  const app = createExpressApp({
    runtime,
    persistence,
    env,
    checkReady: async () =>
      usingMemory ? { ok: true } : checkDbHealth(env.DATABASE_URL),
  });

  const server = http.createServer(app);
  const gateway = attachRealtimeGateway(server, runtime);

  server.listen(env.PORT, env.HOST, () => {
    console.log(`Garden House server listening on http://${env.HOST}:${env.PORT}`);
    console.log(`Run ${runtime.getRunId()} initialized in ${runtime.getStatus()} state.`);
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    await runtime.stopLoop();
    await gateway.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDbPool();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('main.ts')
) {
  void start();
}
