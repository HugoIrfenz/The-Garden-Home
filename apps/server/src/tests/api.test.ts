import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { createExpressApp } from '../main.js';
import { SimulationRuntime } from '../simulation/runtime.js';

describe('REST API', () => {
  async function setup() {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();

    const app = createExpressApp({
      runtime,
      persistence,
      env: {
        NODE_ENV: 'test',
        HOST: '127.0.0.1',
        PORT: 3001,
        WEB_ORIGIN: 'http://localhost:5173',
        PERSISTENCE: 'memory',
        DATABASE_URL: 'mysql://unused',
        AI_PROVIDER: 'local',
        AI_ENABLED: false,
        OPENAI_API_KEY: '',
        OPENAI_MODEL: 'gpt-4o-mini',
        AI_MAX_CONCURRENCY: 2,
        AI_REQUEST_TIMEOUT_MS: 12000,
        AI_MAX_CALLS_PER_RUN: 100,
        AI_RUN_BUDGET_USD: 1,
        AI_TOTAL_DEV_BUDGET_USD: 5,
      },
      checkReady: async () => ({ ok: true }),
    });
    return { app, runtime };
  }

  it('returns health and world state', async () => {
    const { app } = await setup();
    const live = await request(app).get('/health/live');
    expect(live.status).toBe(200);
    expect(live.body.data.status).toBe('ok');

    const state = await request(app).get('/api/v1/worlds/garden_home_v1/state');
    expect(state.status).toBe(200);
    expect(state.body.data.agents).toHaveLength(5);
    expect(state.body.data.status).toBe('PAUSED');
  });

  it('enforces idempotency conflicts and config version conflicts', async () => {
    const { app } = await setup();

    const move1 = await request(app)
      .post('/api/v1/agents/vivianne/move')
      .send({ target: { x: 3.5, z: 6.75 }, mode: 'walk', idempotencyKey: 'k1' });
    expect(move1.status).toBe(202);

    const moveDup = await request(app)
      .post('/api/v1/agents/vivianne/move')
      .send({ target: { x: 3.5, z: 6.75 }, mode: 'walk', idempotencyKey: 'k1' });
    expect(moveDup.status).toBe(202);
    expect(moveDup.body.data.commandId).toBe(move1.body.data.commandId);

    const moveConflict = await request(app)
      .post('/api/v1/agents/vivianne/move')
      .send({ target: { x: 10.5, z: 6.75 }, mode: 'walk', idempotencyKey: 'k1' });
    expect(moveConflict.status).toBe(409);

    const staleEntity = await request(app)
      .post('/api/v1/worlds/garden_home_v1/entities')
      .send({
        expectedConfigVersion: 999,
        assetId: 'prim_table',
        name: 'Stale Table',
        type: 'table',
        zoneId: 'garden',
        transform: { x: 18, y: 0, z: 18, yaw: 0, scale: 1 },
        footprint: { width: 1, depth: 1, blocksNavigation: true },
      });
    expect(staleEntity.status).toBe(409);
  });
});
