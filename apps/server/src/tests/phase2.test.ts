import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { DecisionInput } from '@garden-house/contracts';
import type { DecisionProvider } from '../simulation/decision/providers.js';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { createExpressApp } from '../main.js';
import { commitTaskEffect } from '../simulation/actions/registry.js';
import { BudgetGuard } from '../simulation/decision/budget.js';
import { LocalDecisionProvider } from '../simulation/decision/providers.js';
import { DecisionScheduler } from '../simulation/agents/scheduler.js';
import { SimulationRuntime } from '../simulation/runtime.js';

describe('Phase 2: Actions, Decisions, Budget & Profile API', () => {
  it('ACT-01 & ACT-03: OPEN/CLOSE and DISPLACE/CLEAN_UP mutate world state cleanly', async () => {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();

    const snap = runtime.getSnapshot();
    const entities = snap.entities;
    const vivianne = snap.agents.find((a) => a.id === 'vivianne')!;
    const nixia = snap.agents.find((a) => a.id === 'nixia')!;
    const virelia = snap.agents.find((a) => a.id === 'virelia')!;
    const agentsMap = new Map(snap.agents.map((a) => [a.id, a]));

    // Close Vivianne's open window
    const closeRes = commitTaskEffect({
      agent: vivianne,
      task: {
        id: 't1',
        runId: snap.runId,
        agentId: 'vivianne',
        action: 'CLOSE',
        targetType: 'ENTITY',
        targetId: 'window_vivianne',
        state: 'INTERACTING',
        navVersion: 1,
        waypoints: [],
        waypointIndex: 0,
        createdSimTime: snap.simTime,
      },
      entities,
      allAgents: agentsMap,
      grid: runtime.getGrid(),
      simTime: snap.simTime,
    });
    expect(closeRes.ok).toBe(true);
    expect(entities.find((e) => e.id === 'window_vivianne')!.state.open).toBe(false);

    // Duplicate close rejected
    const dupClose = commitTaskEffect({
      agent: vivianne,
      task: {
        id: 't2',
        runId: snap.runId,
        agentId: 'vivianne',
        action: 'CLOSE',
        targetType: 'ENTITY',
        targetId: 'window_vivianne',
        state: 'INTERACTING',
        navVersion: 1,
        waypoints: [],
        waypointIndex: 0,
        createdSimTime: snap.simTime,
      },
      entities,
      allAgents: agentsMap,
      grid: runtime.getGrid(),
      simTime: snap.simTime,
    });
    expect(dupClose.ok).toBe(false);
    expect(dupClose.failureCode).toBe('ALREADY_CLOSED');

    // Nixia displaces pillow, Virelia cleans it up
    const pillow = entities.find((e) => e.id === 'pillow_nixia')!;
    const homeX = pillow.transform.x;
    const homeZ = pillow.transform.z;

    const displaceRes = commitTaskEffect({
      agent: nixia,
      task: {
        id: 't3',
        runId: snap.runId,
        agentId: 'nixia',
        action: 'DISPLACE',
        targetType: 'ENTITY',
        targetId: 'pillow_nixia',
        state: 'INTERACTING',
        navVersion: 1,
        waypoints: [],
        waypointIndex: 0,
        createdSimTime: snap.simTime,
      },
      entities,
      allAgents: agentsMap,
      grid: runtime.getGrid(),
      simTime: snap.simTime,
    });
    expect(displaceRes.ok).toBe(true);
    expect(pillow.state.displaced).toBe(true);

    const cleanRes = commitTaskEffect({
      agent: virelia,
      task: {
        id: 't4',
        runId: snap.runId,
        agentId: 'virelia',
        action: 'CLEAN_UP',
        targetType: 'ENTITY',
        targetId: 'pillow_nixia',
        state: 'INTERACTING',
        navVersion: 1,
        waypoints: [],
        waypointIndex: 0,
        createdSimTime: snap.simTime,
      },
      entities,
      allAgents: agentsMap,
      grid: runtime.getGrid(),
      simTime: snap.simTime,
    });
    expect(cleanRes.ok).toBe(true);
    expect(pillow.state.displaced).toBe(false);
    expect(pillow.transform.x).toBe(homeX);
    expect(pillow.transform.z).toBe(homeZ);
  });

  it('ACT-04: rejects stale async decision after RESET', async () => {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();
    const oldRunId = runtime.getRunId();

    runtime.enqueueCommand({ id: 'reset-1', type: 'RESET' });
    await runtime.stepTick();

    runtime.enqueueCommand({
      id: 'stale-dec',
      type: 'DECISION_RESULT',
      trigger: 'idle_schedule',
      result: {
        input: {
          runId: oldRunId,
          decisionId: 'd-old',
          agentId: 'angela',
          snapshotRevision: 1,
          taskGeneration: 1,
          simTime: 28800,
          profile: DEFAULT_AGENT_PROFILES[0],
          needs: DEFAULT_AGENT_PROFILES[0].initialNeeds,
          observation: {
            simTime: 28800,
            zoneId: 'bedroom_angela',
            weather: 'clear',
            nearbyEntities: [],
            nearbyAgents: [],
            recentMessages: [],
          },
          candidateActions: [],
        },
        outcome: {
          providerActual: 'local',
          model: 'local-utility-v1',
          proposal: {
            candidateId: 'cand_wait',
            rationale: 'Wait',
            dialogue: null,
            referencedMemoryIds: [],
          },
          latencyMs: 1,
        },
        providerRequested: 'local',
        selectedCandidate: {
          candidateId: 'cand_wait',
          action: 'WAIT',
          targetType: 'NONE',
          estimatedDistanceMeters: 0,
          score: {
            needBenefit: 8,
            preferenceMatch: 0,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 0,
            estimatedTravelCost: 0,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 8,
          },
          summary: 'Wait',
        },
        status: 'ACCEPTED',
      },
    });
    await runtime.stepTick();

    const rec = runtime.getCommandRecord('stale-dec');
    expect(rec?.status).toBe('REJECTED');
    expect(rec?.error).toContain('Stale runId');
  });

  it('AI-02, AI-03, AI-04: falls back to local on provider failure and enforces budget', async () => {
    const failingOpenAi: DecisionProvider = {
      async decide(_input: DecisionInput) {
        throw new Error('HTTP 429 rate limit');
      },
    };

    const budget = new BudgetGuard({
      paidAiEnabled: true,
      provider: 'openai',
      model: 'gpt-4o-mini',
      maxCallsPerRun: 2,
      runBudgetMicroUsd: 3000,
      totalBudgetMicroUsd: 5000,
      estimatedCallMicroUsd: 1500,
    });

    const scheduler = new DecisionScheduler(
      new LocalDecisionProvider(42),
      failingOpenAi,
      budget,
      2,
      5000
    );

    const profile = structuredClone(DEFAULT_AGENT_PROFILES[0]);
    profile.decision.mode = 'auto';

    let capturedStatus = '';
    let capturedProvider = '';
    let capturedReason = '';

    await scheduler.dispatchDecision(
      {
        runId: 'r1',
        decisionId: 'd1',
        agentId: 'angela',
        snapshotRevision: 1,
        taskGeneration: 1,
        simTime: 28800,
        profile,
        needs: profile.initialNeeds,
        observation: {
          simTime: 28800,
          zoneId: 'bedroom_angela',
          weather: 'clear',
          nearbyEntities: [],
          nearbyAgents: [],
          recentMessages: [],
        },
        candidateActions: [
          {
            candidateId: 'cand_wait',
            action: 'WAIT',
            targetType: 'NONE',
            estimatedDistanceMeters: 0,
            score: {
              needBenefit: 8,
              preferenceMatch: 0,
              noveltyBenefit: 0,
              relevantMemoryBenefit: 0,
              socialCoordinationBenefit: 0,
              estimatedTravelCost: 0,
              interruptionCost: 0,
              repetitionPenalty: 0,
              environmentalDiscomfort: 0,
              total: 8,
            },
            summary: 'Wait',
          },
        ],
      },
      (res) => {
        capturedStatus = res.status;
        capturedProvider = res.outcome.providerActual;
        capturedReason = res.fallbackReason ?? '';
      }
    );

    expect(capturedStatus).toBe('FALLBACK');
    expect(capturedProvider).toBe('local');
    expect(capturedReason).toContain('429');
    expect(budget.getStatus().callsThisRun).toBe(1);
  });

  it('autonomous local loop schedules decisions and profile/message APIs work', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, minIntervalSeconds: 0, idleIntervalSeconds: 0 },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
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

    // Profile patch version conflict & success
    const conflict = await request(app)
      .patch('/api/v1/agents/vivianne/profile')
      .send({ expectedProfileVersion: 99, traits: { curiosity: 70 } });
    expect(conflict.status).toBe(409);

    const okPatch = await request(app)
      .patch('/api/v1/agents/vivianne/profile')
      .send({ expectedProfileVersion: 1, traits: { curiosity: 70 } });
    expect(okPatch.status).toBe(202);

    const msgRes = await request(app)
      .post('/api/v1/agents/vivianne/messages')
      .send({ text: 'How is the quiet room?', senderName: 'Hugo' });
    expect(msgRes.status).toBe(202);

    runtime.enqueueCommand({ id: 'start', type: 'START' });
    for (let i = 0; i < 6; i++) {
      await runtime.stepTick();
      await new Promise((r) => setTimeout(r, 15));
    }

    const decRes = await request(app).get('/api/v1/agents/vivianne/decisions');
    expect(decRes.status).toBe(200);
    expect(decRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(runtime.getAgentProfile('vivianne')!.profileVersion).toBe(2);
  });
});
