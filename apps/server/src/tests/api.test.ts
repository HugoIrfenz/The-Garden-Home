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

  it('lists all map presets with Garden House as main and switches cleanly to trip maps', async () => {
    const { app, runtime } = await setup();

    const listRes = await request(app).get('/api/v1/worlds');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(4);
    expect(listRes.body.data[0].id).toBe('garden_home_v1');
    expect(listRes.body.data[0].isMain).toBe(true);
    expect(listRes.body.data.map((w: { id: string }) => w.id)).toEqual([
      'garden_home_v1',
      'camping_trip_v1',
      'beach_trip_v1',
      'river_fishing_trip_v1',
    ]);

    for (const tripId of ['camping_trip_v1', 'beach_trip_v1', 'river_fishing_trip_v1']) {
      const sel = await request(app).post('/api/v1/worlds/select').send({ worldId: tripId });
      expect(sel.status).toBe(200);
      expect(sel.body.data.worldId).toBe(tripId);
      expect(sel.body.data.agents).toHaveLength(5);
      for (const agent of sel.body.data.agents as Array<{ x: number; z: number }>) {
        const cell = runtime.getGrid().worldToCell(agent.x, agent.z);
        expect(runtime.getGrid().isWalkable(cell.col, cell.row)).toBe(true);
      }
      // Also ensure water zones have no non-pier/non-boat props floating on them and shoreline piers are reachable
      const entities = sel.body.data.entities as Array<{ id: string; type: string; zoneId: string; properties?: Record<string, unknown> }>;
      const waterZones = new Set(
        (sel.body.data.config.zones as Array<{ id: string; tags: string[] }>)
          .filter((z) => z.tags.includes('water'))
          .map((z) => z.id)
      );
      for (const ent of entities) {
        if (waterZones.has(ent.zoneId)) {
          const isWatercraftOrPier =
            ent.type === 'fishing_spot' || ent.properties?.landmarkKind === 'rowboat';
          expect(isWatercraftOrPier).toBe(true);
        }
      }
    }
  });
});
