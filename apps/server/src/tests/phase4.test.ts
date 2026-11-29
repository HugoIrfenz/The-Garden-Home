import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_PROFILES,
  DEFAULT_EVENT_RULES,
  GARDEN_HOME_V1,
} from '@garden-house/presets';
import type { AgentMemory } from '@garden-house/contracts';
import { InMemoryPersistence } from '../db/repositories.js';
import { createExpressApp } from '../main.js';
import { buildAgentObservation } from '../simulation/agents/perception.js';
import { generateCandidateActions } from '../simulation/agents/utility.js';
import {
  consolidateAgentBeliefs,
  retrieveScopedMemories,
} from '../simulation/memory/memory-engine.js';
import { SimulationRuntime } from '../simulation/runtime.js';
import { runControlledScenario } from '../simulation/scenarios/runner.js';

describe('Phase 4: Memory, Beliefs, Observatory & Controlled Learning', () => {
  async function setupApi() {
    const manualProfiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(
      GARDEN_HOME_V1,
      manualProfiles,
      DEFAULT_EVENT_RULES
    );
    const runtime = new SimulationRuntime(
      GARDEN_HOME_V1,
      manualProfiles,
      persistence,
      42,
      { initialRules: DEFAULT_EVENT_RULES }
    );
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
    return { runtime, persistence, app };
  }

  it('enforces per-agent memory isolation, archived filtering, and retrieval scoring', () => {
    const vivMem1: AgentMemory = {
      id: 'm1',
      runId: 'run1',
      ownerAgentId: 'vivianne',
      kind: 'EPISODIC',
      sourceType: 'OBSERVATION',
      sourceEventId: 'ev1',
      sourceAgentId: null,
      entityIds: ['window_vivianne'],
      tags: ['storm', 'window', 'fragile', 'open', 'damage'],
      summary: 'Observed bedroom window damaged during storm.',
      facts: { weather: 'storm', objectOpen: true },
      importance: 0.9,
      confidence: 1.0,
      simTime: 1000,
      createdAt: '2026-01-01T00:00:00Z',
      archived: false,
    };
    const vivArchived: AgentMemory = {
      ...vivMem1,
      id: 'm2',
      archived: true,
    };

    const nixiaRetrieved = retrieveScopedMemories([vivMem1, vivArchived], {
      runId: 'run1',
      ownerAgentId: 'nixia',
      simTime: 1200,
      weather: 'storm',
      floodedZoneIds: [],
      nearbyEntities: [
        {
          id: 'window_vivianne',
          type: 'window',
          tags: ['fragile', 'window'],
          state: { open: true },
        },
      ],
    });
    expect(nixiaRetrieved).toHaveLength(0);

    const vivRetrieved = retrieveScopedMemories([vivMem1, vivArchived], {
      runId: 'run1',
      ownerAgentId: 'vivianne',
      simTime: 1200,
      weather: 'storm',
      floodedZoneIds: [],
      nearbyEntities: [
        {
          id: 'window_vivianne',
          type: 'window',
          tags: ['fragile', 'window'],
          state: { open: true },
        },
      ],
    });
    expect(vivRetrieved).toHaveLength(1);
    expect(vivRetrieved[0].id).toBe('m1');
    expect(vivRetrieved[0].retrievalScore).toBeGreaterThan(5);
  });

  it('consolidates beliefs from TENTATIVE -> SUPPORTED -> CONTESTED cleanly', () => {
    const m1: AgentMemory = {
      id: 'm1',
      runId: 'r1',
      ownerAgentId: 'angela',
      kind: 'EPISODIC',
      sourceType: 'OBSERVATION',
      entityIds: ['window_angela'],
      tags: ['storm', 'window', 'fragile', 'open', 'damage'],
      summary: 'Incident 1',
      facts: {},
      importance: 0.9,
      confidence: 1,
      simTime: 100,
      createdAt: '2026-01-01T00:00:00Z',
      archived: false,
    };
    const m2: AgentMemory = { ...m1, id: 'm2', simTime: 300, summary: 'Incident 2' };
    const mContra: AgentMemory = {
      ...m1,
      id: 'm3',
      tags: ['storm', 'window', 'open', 'unharmed', 'contradiction'],
      summary: 'Window stayed intact in another storm',
      simTime: 500,
    };

    const b1 = consolidateAgentBeliefs({
      runId: 'r1',
      ownerAgentId: 'angela',
      memories: [m1],
      existingBeliefs: [],
      simTime: 100,
    });
    expect(b1[0].status).toBe('TENTATIVE');
    expect(b1[0].suggestedAction).toBe('CLOSE');

    const b2 = consolidateAgentBeliefs({
      runId: 'r1',
      ownerAgentId: 'angela',
      memories: [m1, m2],
      existingBeliefs: b1,
      simTime: 300,
    });
    expect(b2[0].status).toBe('SUPPORTED');
    expect(b2[0].confidence).toBeCloseTo(0.75, 2);

    const b3 = consolidateAgentBeliefs({
      runId: 'r1',
      ownerAgentId: 'angela',
      memories: [m1, m2, mContra],
      existingBeliefs: b2,
      simTime: 500,
    });
    expect(b3[0].status).toBe('CONTESTED');
    expect(b3[0].contradictingMemoryIds).toEqual(['m3']);
  });

  it('applies generic relevantMemoryBenefit to candidate scoring without hardcoded agent names', () => {
    const profile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === 'zaria')!);
    const entities = structuredClone(GARDEN_HOME_V1.entities).map((e) => ({
      id: e.id,
      assetId: e.assetId,
      name: e.name,
      type: e.type,
      zoneId: e.zoneId,
      transform: { ...e.transform },
      footprint: { ...e.footprint },
      tags: [...e.tags],
      capabilities: [...e.capabilities],
      properties: { ...e.properties },
      state: { ...e.initialState, open: true },
    }));
    const win = entities.find((e) => e.id === 'window_vivianne')!;
    const agentState = {
      id: profile.id,
      displayName: profile.displayName,
      accentColor: profile.accentColor,
      spriteAssetId: profile.spriteAssetId,
      homeZoneId: profile.homeZoneId,
      x: win.transform.x,
      z: win.transform.z + 1,
      facing: 0,
      zoneId: win.zoneId,
      needs: { energy: 35, social: 70, stimulation: 70, comfort: 60 },
      providerMode: 'local' as const,
      activeTask: null,
      speechBubble: null,
    };

    const obsNoMem = buildAgentObservation({
      agent: agentState,
      profile,
      allAgents: [agentState],
      entities,
      recentMessages: [],
      weather: 'storm',
      simTime: 1000,
    });
    const candsNoMem = generateCandidateActions({
      agent: agentState,
      profile,
      observation: obsNoMem,
      allAgents: [agentState],
      allEntities: entities,
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    const obsWithMem = buildAgentObservation({
      agent: agentState,
      profile,
      allAgents: [agentState],
      entities,
      recentMessages: [],
      weather: 'storm',
      simTime: 1000,
      relevantMemories: [
        {
          id: 'mem_1',
          kind: 'EPISODIC',
          sourceType: 'OBSERVATION',
          entityIds: ['window_vivianne'],
          tags: ['storm', 'window', 'fragile', 'damage'],
          summary: 'Window broke during storm',
          importance: 0.9,
          confidence: 1,
          retrievalScore: 8,
          simTime: 800,
        },
      ],
      relevantBeliefs: [
        {
          id: 'bel_1',
          runId: 'r1',
          ownerAgentId: profile.id,
          associationKey: 'storm_open_window_damage',
          subjectTag: 'window',
          contextTags: ['storm', 'fragile', 'openable'],
          outcomeType: 'object_damage',
          suggestedAction: 'CLOSE',
          supportingMemoryIds: ['mem_1', 'mem_2'],
          contradictingMemoryIds: [],
          confidence: 0.75,
          status: 'SUPPORTED',
          lastUpdatedSimTime: 900,
        },
      ],
    });
    const candsWithMem = generateCandidateActions({
      agent: agentState,
      profile,
      observation: obsWithMem,
      allAgents: [agentState],
      allEntities: entities,
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    const closeNo = candsNoMem.find((c) => c.action === 'CLOSE' && c.targetId === 'window_vivianne')!;
    const closeYes = candsWithMem.find((c) => c.action === 'CLOSE' && c.targetId === 'window_vivianne')!;
    expect(closeNo.score.relevantMemoryBenefit).toBe(0);
    expect(closeYes.score.relevantMemoryBenefit).toBeGreaterThan(20);
    expect(closeYes.score.total).toBeGreaterThan(closeNo.score.total);
  });

  it('runs S05 Storm Learning vs S06 Counterfactual and S07 Social Sharing scenarios honestly', async () => {
    const stormRes = await runControlledScenario({
      req: {
        scenarioId: 'storm_learning_v1',
        providerMode: 'local',
        seed: 42,
        targetAgentId: 'vivianne',
      },
      worldConfig: GARDEN_HOME_V1,
      profiles: DEFAULT_AGENT_PROFILES,
      rules: DEFAULT_EVENT_RULES,
    });

    expect(stormRes.targetAgentMemories.length).toBeGreaterThanOrEqual(2);
    expect(stormRes.targetAgentBeliefs.some((b) => b.status === 'SUPPORTED')).toBe(true);
    expect(stormRes.comparison?.withMemoryBenefit).toBeGreaterThan(20);
    expect(stormRes.comparison?.counterfactualBenefit).toBe(0);
    expect(stormRes.comparison?.withMemoryAction).toBe('CLOSE');
    expect(stormRes.finalWindowState?.open).toBe(false);
    expect(stormRes.finalWindowState?.condition).toBe(100);
    // Isolation: uninformed agents don't magically copy Vivianne's memories
    expect(stormRes.otherAgentMemoryCounts.nixia).toBe(0);

    const shareRes = await runControlledScenario({
      req: {
        scenarioId: 'social_sharing_v1',
        providerMode: 'local',
        seed: 42,
        targetAgentId: 'vivianne',
      },
      worldConfig: GARDEN_HOME_V1,
      profiles: DEFAULT_AGENT_PROFILES,
      rules: DEFAULT_EVENT_RULES,
    });
    expect(shareRes.targetAgentMemories.some((m) => m.kind === 'SOCIAL' && m.confidence === 0.7)).toBe(true);
    expect(shareRes.otherAgentMemoryCounts.nixia).toBe(0);
  });

  it('serves Observatory Memory, Belief, Metrics, Export (JSON/NDJSON), and Scenario REST endpoints', async () => {
    const { app } = await setupApi();

    const createMem = await request(app)
      .post('/api/v1/agents/vivianne/memories')
      .send({
        kind: 'EPISODIC',
        sourceType: 'OPERATOR',
        entityIds: ['window_vivianne'],
        tags: ['storm', 'window', 'fragile', 'damage'],
        summary: 'Operator recorded window damage during storm.',
      });
    expect(createMem.status).toBe(201);
    const memId = createMem.body.data.id as string;

    const listMem = await request(app).get('/api/v1/agents/vivianne/memories?tag=storm');
    expect(listMem.status).toBe(200);
    expect(listMem.body.data).toHaveLength(1);

    const beliefs = await request(app).get('/api/v1/agents/vivianne/beliefs');
    expect(beliefs.status).toBe(200);
    expect(beliefs.body.data[0].status).toBe('TENTATIVE');

    const arch = await request(app)
      .patch(`/api/v1/agents/vivianne/memories/${memId}`)
      .send({ archived: true });
    expect(arch.status).toBe(200);
    expect(arch.body.data.archived).toBe(true);

    const listAfterArch = await request(app).get('/api/v1/agents/vivianne/memories');
    expect(listAfterArch.body.data).toHaveLength(0);

    const metricsRes = await request(app).get('/api/v1/runs/current/metrics');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.data.runId).toBeTruthy();

    const exportJson = await request(app).get('/api/v1/runs/current/export?format=json');
    expect(exportJson.status).toBe(200);
    expect(exportJson.body.data.schemaVersion).toBe(1);

    const exportNdjson = await request(app).get('/api/v1/runs/current/export?format=ndjson');
    expect(exportNdjson.status).toBe(200);
    expect(exportNdjson.text).toContain('"recordType":"meta"');

    const scenRes = await request(app)
      .post('/api/v1/scenarios/run')
      .send({ scenarioId: 'storm_learning_v1', providerMode: 'local' });
    expect(scenRes.status).toBe(200);
    expect(scenRes.body.data.comparison.withMemoryAction).toBe('CLOSE');
  });
});
