import crypto from 'node:crypto';
import type {
  AgentBelief,
  AgentMemory,
  AgentProfile,
  DecisionRecord,
  EventRule,
  RunMetrics,
  RunScenarioRequest,
  WorldConfig,
} from '@garden-house/contracts';
import { InMemoryPersistence } from '../../db/repositories.js';
import { SimulationRuntime } from '../runtime.js';

export interface ScenarioRunResult {
  scenarioId: RunScenarioRequest['scenarioId'];
  mode: 'fixture' | 'local';
  seed: number;
  targetAgentId: string;
  stages: Array<{
    id: string;
    label: string;
    simTime: number;
    details: Record<string, unknown>;
  }>;
  finalWindowState: {
    open: boolean;
    condition: number;
  } | null;
  targetAgentDecisions: Array<{
    id: string;
    action: string;
    targetId?: string;
    providerActual: string;
    rationale: string;
    referencedMemoryIds: string[];
    closeScore?: { total: number; relevantMemoryBenefit: number } | null;
    restScore?: { total: number } | null;
  }>;
  targetAgentMemories: AgentMemory[];
  targetAgentBeliefs: AgentBelief[];
  otherAgentMemoryCounts: Record<string, number>;
  metrics: RunMetrics;
  comparison?: {
    withMemoryAction: string | null;
    withMemoryCloseScore: number | null;
    withMemoryBenefit: number | null;
    withMemoryConditionAfter: number | null;
    counterfactualAction: string | null;
    counterfactualCloseScore: number | null;
    counterfactualBenefit: number | null;
    counterfactualConditionAfter: number | null;
  };
}

function buildScenarioRule(baseRules: EventRule[]): EventRule[] {
  const existing = baseRules.find((r) => r.id === 'storm_open_fragile_window_damage');
  const rule: EventRule = existing
    ? {
        ...structuredClone(existing),
        enabled: true,
        delaySimMinutes: 3,
        cooldownSimMinutes: 4,
        probability: 1,
      }
    : {
        id: 'storm_open_fragile_window_damage',
        version: 1,
        enabled: true,
        trigger: { eventType: 'WEATHER_CHANGED', filters: { weather: 'storm' } },
        targetSelector: { entityTagsAll: ['fragile', 'weather-sensitive', 'openable'] },
        conditions: [
          { field: 'world.weather', op: 'eq', value: 'storm' },
          { field: 'entity.state.open', op: 'eq', value: true },
          { field: 'entity.properties.weatherExposure', op: 'gte', value: 0.5 },
        ],
        delaySimMinutes: 3,
        cooldownSimMinutes: 4,
        probability: 1,
        effects: [{ type: 'DAMAGE_OBJECT', amount: 30 }],
      };
  return [rule];
}

async function runStormSingleCondition(params: {
  worldConfig: WorldConfig;
  profiles: AgentProfile[];
  rules: EventRule[];
  providerMode: 'local' | 'fixture';
  seed: number;
  targetAgentId: string;
  withPriorIncidents: boolean;
  scenarioId: RunScenarioRequest['scenarioId'];
}): Promise<ScenarioRunResult> {
  const {
    worldConfig,
    profiles,
    rules,
    providerMode,
    seed,
    targetAgentId,
    withPriorIncidents,
    scenarioId,
  } = params;

  const world = structuredClone(worldConfig);
  const scenarioRules = buildScenarioRule(rules);
  const clonedProfiles = structuredClone(profiles).map((p) => ({
    ...p,
    decision: {
      ...p.decision,
      // Pause autonomous actions for non-target agents during controlled episode setup
      mode: (p.id === targetAgentId ? 'paused' : 'paused') as AgentProfile['decision']['mode'],
      minIntervalSeconds: 0,
      idleIntervalSeconds: 5,
    },
  }));

  const persistence = new InMemoryPersistence(world, clonedProfiles, scenarioRules);
  const runtime = new SimulationRuntime(world, clonedProfiles, persistence, seed, {
    initialRules: scenarioRules,
    memoryAblation: !withPriorIncidents,
  });
  await runtime.initialize();

  const stages: ScenarioRunResult['stages'] = [];
  const winId = `window_${targetAgentId}`;
  const targetWindow = world.entities.find((e) => e.id === winId) ? winId : 'window_vivianne';

  const ensureTargetNearWindowAndOpen = async (condition = 100) => {
    const snap = runtime.getSnapshot();
    const win = snap.entities.find((e) => e.id === targetWindow);
    if (!win) return;
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'PATCH_ENTITY',
      entityId: targetWindow,
      payload: {
        expectedConfigVersion: snap.configVersion,
        state: { ...win.state, open: true, condition },
      },
    });
    await runtime.stepTick(true);

    // Move target agent inside the same room as targetWindow via logged relocate
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'MOVE_AGENT',
      agentId: targetAgentId,
      target: { x: Math.max(1.5, win.transform.x), z: Math.max(1.5, win.transform.z + 1) },
      mode: 'relocate',
    });
    await runtime.stepTick(true);
  };

  const advanceSimSeconds = async (seconds: number, yieldMicrotasks = false) => {
    const startSim = runtime.getSnapshot().simTime;
    let guard = 0;
    while (runtime.getSnapshot().simTime - startSim < seconds && guard < 200) {
      await runtime.stepTick(true);
      if (yieldMicrotasks) {
        await new Promise((r) => setTimeout(r, 5));
      }
      guard++;
    }
  };

  if (withPriorIncidents) {
    // Episode 1: storm damages open window -> observed episodic memory #1
    await ensureTargetNearWindowAndOpen(100);
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'TRIGGER_EVENT',
      payload: { type: 'WEATHER_CHANGED', payload: { weather: 'storm' } },
    });
    await advanceSimSeconds(210);
    const snap1 = runtime.getSnapshot();
    const w1 = snap1.entities.find((e) => e.id === targetWindow);
    stages.push({
      id: 'incident_one',
      label: 'Episode 1: Storm damaged open window while observed',
      simTime: snap1.simTime,
      details: {
        windowId: targetWindow,
        conditionAfter: w1?.state.condition ?? null,
        memoriesCount: (await runtime.getAgentMemories(targetAgentId)).length,
      },
    });

    // Cooldown + restore window via logged operator event
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'TRIGGER_EVENT',
      payload: { type: 'WEATHER_CHANGED', payload: { weather: 'clear' } },
    });
    await advanceSimSeconds(270);

    // Episode 2: restore window -> second storm damages it -> SUPPORTED belief
    await ensureTargetNearWindowAndOpen(100);
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'TRIGGER_EVENT',
      payload: { type: 'WEATHER_CHANGED', payload: { weather: 'storm' } },
    });
    await advanceSimSeconds(210);
    const snap2 = runtime.getSnapshot();
    const w2 = snap2.entities.find((e) => e.id === targetWindow);
    const bel2 = await runtime.getAgentBeliefs(targetAgentId);
    stages.push({
      id: 'incident_two',
      label: 'Episode 2: Repeated storm damage consolidates SUPPORTED belief',
      simTime: snap2.simTime,
      details: {
        windowId: targetWindow,
        conditionAfter: w2?.state.condition ?? null,
        memoriesCount: (await runtime.getAgentMemories(targetAgentId)).length,
        beliefs: bel2.map((b) => ({
          key: b.associationKey,
          status: b.status,
          confidence: b.confidence,
        })),
      },
    });

    // Clear & advance cooldown before Episode 3
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'TRIGGER_EVENT',
      payload: { type: 'WEATHER_CHANGED', payload: { weather: 'clear' } },
    });
    await advanceSimSeconds(270);
  }

  // Episode 3 (or Counterfactual): restore open window, tire agent (energy: 35), enable decisions, start storm
  await ensureTargetNearWindowAndOpen(100);
  const agState = runtime.getSnapshot().agents.find((a) => a.id === targetAgentId);
  if (agState) {
    agState.needs.energy = 35;
  }

  const prof = clonedProfiles.find((p) => p.id === targetAgentId);
  if (prof) {
    runtime.enqueueCommand({
      id: crypto.randomUUID(),
      type: 'PATCH_AGENT_PROFILE',
      agentId: targetAgentId,
      payload: {
        expectedProfileVersion: prof.profileVersion,
        decision: { mode: providerMode, minIntervalSeconds: 0, idleIntervalSeconds: 5 },
      },
    });
  }
  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'START',
  });
  await runtime.stepTick(true);

  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'TRIGGER_EVENT',
    payload: { type: 'WEATHER_CHANGED', payload: { weather: 'storm' } },
  });

  // Step & allow async local/fixture decision microtasks to enqueue and execute through due check
  await advanceSimSeconds(240, true);

  const finalSnap = runtime.getSnapshot();
  const finalWin = finalSnap.entities.find((e) => e.id === targetWindow);
  const decisions = await persistence.listDecisions(runtime.getRunId(), targetAgentId, 20);
  const memories = await runtime.getAgentMemories(targetAgentId);
  const beliefs = await runtime.getAgentBeliefs(targetAgentId);
  const metrics = await runtime.getRunMetrics();

  const otherAgentMemoryCounts: Record<string, number> = {};
  for (const ag of finalSnap.agents) {
    if (ag.id === targetAgentId) continue;
    otherAgentMemoryCounts[ag.id] = (await runtime.getAgentMemories(ag.id)).length;
  }

  stages.push({
    id: withPriorIncidents ? 'anticipation' : 'counterfactual',
    label: withPriorIncidents
      ? 'Episode 3: Storm returns while tired -> memory-conditioned decision'
      : 'Counterfactual: Identical state & seed with memory ablation',
    simTime: finalSnap.simTime,
    details: {
      windowOpenAfter: finalWin?.state.open ?? null,
      windowConditionAfter: finalWin?.state.condition ?? null,
      ruleEffectsSkipped: metrics.ruleEffectsSkipped,
      decisionsMade: decisions.length,
    },
  });

  return {
    scenarioId,
    mode: providerMode,
    seed,
    targetAgentId,
    stages,
    finalWindowState: finalWin
      ? {
          open: Boolean(finalWin.state.open),
          condition: Number(finalWin.state.condition ?? 100),
        }
      : null,
    targetAgentDecisions: decisions.map((d: DecisionRecord) => {
      const closeCand = d.candidates.find(
        (c) => c.action === 'CLOSE' && c.targetId === targetWindow
      );
      const restCand = d.candidates.find((c) => c.action === 'REST');
      return {
        id: d.id,
        action: d.action,
        targetId: d.targetId,
        providerActual: d.providerActual,
        rationale: d.rationale,
        referencedMemoryIds: d.referencedMemoryIds ?? [],
        closeScore: closeCand
          ? {
              total: closeCand.score.total,
              relevantMemoryBenefit: closeCand.score.relevantMemoryBenefit,
            }
          : null,
        restScore: restCand ? { total: restCand.score.total } : null,
      };
    }),
    targetAgentMemories: memories,
    targetAgentBeliefs: beliefs,
    otherAgentMemoryCounts,
    metrics,
  };
}

async function runSocialSharingScenario(params: {
  worldConfig: WorldConfig;
  profiles: AgentProfile[];
  rules: EventRule[];
  providerMode: 'local' | 'fixture';
  seed: number;
}): Promise<ScenarioRunResult> {
  const world = structuredClone(params.worldConfig);
  const scenarioRules = buildScenarioRule(params.rules);
  const clonedProfiles = structuredClone(params.profiles).map((p) => ({
    ...p,
    decision: { ...p.decision, mode: 'paused' as const },
  }));
  const persistence = new InMemoryPersistence(world, clonedProfiles, scenarioRules);
  const runtime = new SimulationRuntime(world, clonedProfiles, persistence, params.seed, {
    initialRules: scenarioRules,
  });
  await runtime.initialize();

  // Seed Vivianne with learned storm-window memories via OPERATOR/FIXTURE provenance
  await runtime.addOperatorMemory('vivianne', {
    kind: 'EPISODIC',
    sourceType: 'FIXTURE',
    entityIds: ['window_vivianne'],
    tags: ['storm', 'window', 'fragile', 'open', 'damage'],
    summary: 'Observed bedroom window damaged twice during storms while left open.',
    facts: { weather: 'storm', conditionAfter: 70 },
    importance: 0.9,
    confidence: 1.0,
  });
  await runtime.addOperatorMemory('vivianne', {
    kind: 'PROCEDURAL',
    sourceType: 'FIXTURE',
    entityIds: ['window_vivianne'],
    tags: ['storm', 'window', 'fragile', 'closed', 'prevented'],
    summary: 'Closing open window during storm prevented further damage.',
    facts: { weather: 'storm', objectOpen: false },
    importance: 0.9,
    confidence: 1.0,
  });

  // Relocate Angela near Vivianne and instruct Vivianne to tell Angela
  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'MOVE_AGENT',
    agentId: 'angela',
    target: { x: 3.5, z: 3.0 },
    mode: 'relocate',
  });
  await runtime.stepTick(true);

  // Send message directly to Vivianne and let her communicate once
  const vivProfile = clonedProfiles.find((p) => p.id === 'vivianne')!;
  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'PATCH_AGENT_PROFILE',
    agentId: 'vivianne',
    payload: {
      expectedProfileVersion: vivProfile.profileVersion,
      decision: { mode: params.providerMode, minIntervalSeconds: 0, idleIntervalSeconds: 5 },
    },
  });
  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'START',
  });
  runtime.enqueueCommand({
    id: crypto.randomUUID(),
    type: 'SEND_OPERATOR_MESSAGE',
    agentId: 'vivianne',
    senderName: 'Hugo',
    text: 'Tell Angela to close open windows during a storm because of damage.',
  });

  for (let i = 0; i < 40; i++) {
    await runtime.stepTick(true);
    await new Promise((r) => setTimeout(r, 10));
  }

  const angelaMemories = await runtime.getAgentMemories('angela');
  const angelaBeliefs = await runtime.getAgentBeliefs('angela');
  const nixiaMemories = await runtime.getAgentMemories('nixia');
  const metrics = await runtime.getRunMetrics();

  return {
    scenarioId: 'social_sharing_v1',
    mode: params.providerMode,
    seed: params.seed,
    targetAgentId: 'angela',
    stages: [
      {
        id: 'sharing',
        label: 'Vivianne shares storm-window report with Angela while Nixia remains uninformed',
        simTime: runtime.getSnapshot().simTime,
        details: {
          angelaSocialMemories: angelaMemories.filter((m) => m.kind === 'SOCIAL').length,
          angelaBeliefCount: angelaBeliefs.length,
          nixiaMemories: nixiaMemories.length,
        },
      },
    ],
    finalWindowState: null,
    targetAgentDecisions: [],
    targetAgentMemories: angelaMemories,
    targetAgentBeliefs: angelaBeliefs,
    otherAgentMemoryCounts: {
      vivianne: (await runtime.getAgentMemories('vivianne')).length,
      nixia: nixiaMemories.length,
    },
    metrics,
  };
}

export async function runControlledScenario(params: {
  req: RunScenarioRequest;
  worldConfig: WorldConfig;
  profiles: AgentProfile[];
  rules: EventRule[];
}): Promise<ScenarioRunResult> {
  const { req, worldConfig, profiles, rules } = params;

  if (req.scenarioId === 'social_sharing_v1') {
    return runSocialSharingScenario({
      worldConfig,
      profiles,
      rules,
      providerMode: req.providerMode,
      seed: req.seed,
    });
  }

  if (req.scenarioId === 'storm_counterfactual_v1') {
    return runStormSingleCondition({
      worldConfig,
      profiles,
      rules,
      providerMode: req.providerMode,
      seed: req.seed,
      targetAgentId: req.targetAgentId,
      withPriorIncidents: false,
      scenarioId: 'storm_counterfactual_v1',
    });
  }

  // Run both Storm Learning and Counterfactual side-by-side so Studio can compare honestly
  const [withMemory, counterfactual] = await Promise.all([
    runStormSingleCondition({
      worldConfig,
      profiles,
      rules,
      providerMode: req.providerMode,
      seed: req.seed,
      targetAgentId: req.targetAgentId,
      withPriorIncidents: true,
      scenarioId: 'storm_learning_v1',
    }),
    runStormSingleCondition({
      worldConfig,
      profiles,
      rules,
      providerMode: req.providerMode,
      seed: req.seed,
      targetAgentId: req.targetAgentId,
      withPriorIncidents: false,
      scenarioId: 'storm_counterfactual_v1',
    }),
  ]);

  const mDec = withMemory.targetAgentDecisions[0] ?? null;
  const cDec = counterfactual.targetAgentDecisions[0] ?? null;

  return {
    ...withMemory,
    comparison: {
      withMemoryAction: mDec?.action ?? null,
      withMemoryCloseScore: mDec?.closeScore?.total ?? null,
      withMemoryBenefit: mDec?.closeScore?.relevantMemoryBenefit ?? null,
      withMemoryConditionAfter: withMemory.finalWindowState?.condition ?? null,
      counterfactualAction: cDec?.action ?? null,
      counterfactualCloseScore: cDec?.closeScore?.total ?? null,
      counterfactualBenefit: cDec?.closeScore?.relevantMemoryBenefit ?? null,
      counterfactualConditionAfter: counterfactual.finalWindowState?.condition ?? null,
    },
  };
}
