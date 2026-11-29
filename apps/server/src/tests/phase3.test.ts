import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_PROFILES,
  DEFAULT_EVENT_RULES,
  GARDEN_HOME_V1,
} from '@garden-house/presets';
import { validateGlbBuffer } from '../assets/glb-validator.js';
import { InMemoryPersistence } from '../db/repositories.js';
import { createExpressApp } from '../main.js';
import { SimulationRuntime } from '../simulation/runtime.js';

function createMinimalValidGlb(jsonObj: Record<string, unknown> = { asset: { version: '2.0' } }): Buffer {
  const jsonStr = JSON.stringify(jsonObj);
  const padLen = (4 - (Buffer.byteLength(jsonStr) % 4)) % 4;
  const jsonBuf = Buffer.from(jsonStr + ' '.repeat(padLen), 'utf8');
  const totalLen = 12 + 8 + jsonBuf.byteLength;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0); // "glTF"
  out.writeUInt32LE(2, 4); // version 2
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.byteLength, 12);
  out.writeUInt32LE(0x4e4f534a, 16); // "JSON"
  jsonBuf.copy(out, 20);
  return out;
}

describe('Phase 3: Assets, Rules, Weather & Safe Flood', () => {
  async function setup(rules = DEFAULT_EVENT_RULES) {
    const manualProfiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, manualProfiles, rules);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, manualProfiles, persistence, 42, {
      initialRules: rules,
    });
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
        AI_MAX_CALLS_PER_RUN: 400,
        AI_RUN_BUDGET_USD: 1,
        AI_TOTAL_DEV_BUDGET_USD: 5,
      },
      checkReady: async () => ({ ok: true }),
    });
    return { app, runtime, persistence };
  }

  it('ASSET-01: validates GLB binary headers, rejects traversal/malformed, and blocks deleting referenced asset', async () => {
    const bad = validateGlbBuffer(Buffer.from('not a glb'));
    expect(bad.ok).toBe(false);

    const extUri = createMinimalValidGlb({
      asset: { version: '2.0' },
      buffers: [{ uri: 'https://evil.example.com/a.bin', byteLength: 4 }],
    });
    expect(validateGlbBuffer(extUri).ok).toBe(false);

    const { app, runtime } = await setup();
    const validGlb = createMinimalValidGlb();
    const upload = await request(app).post('/api/v1/assets').send({
      name: 'Test Statue',
      license: 'CC0',
      base64Glb: validGlb.toString('base64'),
    });
    expect(upload.status).toBe(201);
    const assetId = upload.body.data.id as string;

    const fetched = await request(app).get(`/api/v1/assets/${assetId}/content`);
    expect(fetched.status).toBe(200);

    // Place entity referencing the asset
    const place = await request(app)
      .post('/api/v1/worlds/garden_home_v1/entities')
      .send({
        expectedConfigVersion: runtime.getSnapshot().configVersion,
        assetId,
        name: 'Test Statue',
        type: 'landmark',
        zoneId: 'garden',
        transform: { x: 18, y: 0, z: 18, yaw: 0, scale: 1 },
        footprint: { width: 1, depth: 1, blocksNavigation: true },
      });
    expect(place.status).toBe(202);
    await runtime.stepTick();

    const delInUse = await request(app).delete(`/api/v1/assets/${assetId}`);
    expect(delInUse.status).toBe(409);
  });

  it('RULE-01 & RULE-02: storm damages open fragile window at due time and skips when closed', async () => {
    const deterministicRule = [
      {
        ...DEFAULT_EVENT_RULES[0],
        delaySimMinutes: 1, // 60 sim-seconds
        probability: 1,
      },
    ];
    const { app, runtime, persistence } = await setup(deterministicRule);
    runtime.enqueueCommand({ id: 'start', type: 'START' });

    // Trigger storm with window open
    const stormRes = await request(app)
      .post('/api/v1/worlds/garden_home_v1/events')
      .send({ type: 'WEATHER_CHANGED', payload: { weather: 'storm' } });
    expect(stormRes.status).toBe(202);

    // Advance 3 ticks (each tick at 1x = +6 simSeconds, 12 ticks = +72 simSeconds > 60s)
    for (let i = 0; i < 12; i++) {
      await runtime.stepTick();
    }

    const winAfter = runtime
      .getSnapshot()
      .entities.find((e) => e.id === 'window_vivianne')!;
    expect(winAfter.state.condition).toBe(70);

    // Now reset, start storm while open (schedules check), then close window BEFORE due time -> RULE_EFFECT_SKIPPED
    runtime.enqueueCommand({ id: 'rst', type: 'RESET' });
    await runtime.stepTick();
    runtime.enqueueCommand({ id: 'start2', type: 'START' });
    await runtime.stepTick();

    await request(app)
      .post('/api/v1/worlds/garden_home_v1/events')
      .send({ type: 'WEATHER_CHANGED', payload: { weather: 'storm' } });
    await runtime.stepTick();

    const cfgVer = runtime.getSnapshot().configVersion;
    runtime.enqueueCommand({
      id: 'close-win',
      type: 'PATCH_ENTITY',
      entityId: 'window_vivianne',
      payload: { expectedConfigVersion: cfgVer, state: { open: false } },
    });
    for (let i = 0; i < 12; i++) {
      await runtime.stepTick();
    }

    const winClosed = runtime
      .getSnapshot()
      .entities.find((e) => e.id === 'window_vivianne')!;
    expect(winClosed.state.condition).toBe(100);
    const events = await persistence.listEvents(runtime.getRunId(), 50);
    expect(events.some((e) => e.type === 'RULE_EFFECT_SKIPPED')).toBe(true);
  });

  it('SAFE-01 & SAFE-02: flood relocates stranded agents safely and rejects blocking all safe zones', async () => {
    const { app, runtime, persistence } = await setup();

    // Put Zaria in the garden
    runtime.enqueueCommand({
      id: 'put-garden',
      type: 'MOVE_AGENT',
      agentId: 'zaria',
      target: { x: 10.0, z: 18.0 },
      mode: 'relocate',
    });
    await runtime.stepTick();
    expect(runtime.getAgent('zaria')!.zoneId).toBe('garden');

    // Flood garden -> Zaria is safely relocated indoors
    const floodOk = await request(app)
      .post('/api/v1/worlds/garden_home_v1/events')
      .send({ type: 'FLOOD_ZONE', payload: { zoneIds: ['garden'] } });
    expect(floodOk.status).toBe(202);
    await runtime.stepTick();

    const zariaAfter = runtime.getAgent('zaria')!;
    expect(['living_room', 'kitchen_dining']).toContain(zariaAfter.zoneId);
    const events = await persistence.listEvents(runtime.getRunId(), 30);
    expect(events.some((e) => e.type === 'SAFETY_RELOCATION')).toBe(true);

    // Attempt to flood all safe zones -> rejected atomically with 400
    const floodImpossible = await request(app)
      .post('/api/v1/worlds/garden_home_v1/events')
      .send({
        type: 'FLOOD_ZONE',
        payload: { zoneIds: ['living_room', 'kitchen_dining'] },
      });
    expect(floodImpossible.status).toBe(400);
    expect(floodImpossible.body.error.code).toBe('SAFETY_INVARIANT_VIOLATION');
  });
});
