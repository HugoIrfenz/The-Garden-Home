import type {
  AgentBelief,
  AgentMemory,
  AgentMessageRecord,
  AgentProfile,
  AgentRuntimeState,
  AgentTaskSummary,
  BudgetStatus,
  CreateMemoryRequest,
  EntityRuntimeState,
  EventRule,
  RealtimeMessage,
  RunExportBundle,
  RunMetrics,
  RuntimeStatus,
  ScheduledEffectRecord,
  WorldConfig,
  WorldEvent,
  WorldSnapshot,
} from '@garden-house/contracts';
import type { SimulationPersistence, TrajectorySampleRecord } from '../db/repositories.js';
import {
  commitTaskEffect,
  releaseEntityReservationsForAgent,
} from './actions/registry.js';
import { applyNeedDelta, updateAgentNeeds } from './agents/needs.js';
import {
  parseOperatorCommand,
  type ParsedOperatorCommand,
} from './agents/command-parser.js';
import { buildAgentObservation } from './agents/perception.js';
import {
  buildDecisionRecord,
  DecisionScheduler,
} from './agents/scheduler.js';
import { computeInitiativeScore, generateCandidateActions } from './agents/utility.js';
import { SimulationClock } from './clock.js';
import { CommandQueue, type CommandRecord, type SimulationCommand } from './command-queue.js';
import { BudgetGuard } from './decision/budget.js';
import { LocalDecisionProvider, type DecisionProvider } from './decision/providers.js';
import { RuleEngine } from './events/rule-engine.js';
import {
  consolidateAgentBeliefs,
  createActionMemory,
  createSocialSharedMemory,
  createWindowDamageMemory,
  retrieveScopedMemories,
} from './memory/memory-engine.js';
import { findPathAStar } from './navigation/astar.js';
import { OccupancyGrid } from './navigation/grid.js';
import {
  findEntityInteractionPath,
  findZoneWalkablePoint,
  resolveNearestWalkablePoint,
} from './navigation/interaction-points.js';
import {
  findAnySafeWalkableCell,
  relocateStrandedAgents,
} from './safety/relocation.js';

export type RealtimeBroadcastFn = (msg: RealtimeMessage) => void;

const TICK_MS = 100;
const REAL_DT_SECONDS = TICK_MS / 1000;

export class SimulationRuntime {
  private config: WorldConfig;
  private profiles: AgentProfile[];
  private entities: EntityRuntimeState[] = [];
  private agents = new Map<string, AgentRuntimeState>();
  private grid: OccupancyGrid;
  private clock: SimulationClock;
  private readonly commandQueue = new CommandQueue();
  private readonly listeners = new Set<RealtimeBroadcastFn>();

  private runId: string;
  private seed: number;
  private status: RuntimeStatus = 'PAUSED';
  private worldRevision = 1;
  private navVersion = 1;
  private eventSeq = 0;
  private realtimeSeq = 0;
  private tickCount = 0;
  private tickTimer: NodeJS.Timeout | null = null;
  private lastTrajectoryTick = new Map<string, number>();
  private readonly taskGenerations = new Map<string, number>();
  private readonly recentActionKeys = new Map<string, string[]>();
  private readonly pendingDialogue = new Map<string, string | null>();
  private readonly pendingOperatorInteractions = new Map<
    string,
    Extract<ParsedOperatorCommand, { kind: 'INTERACT_AGENT' }>
  >();
  private readonly interactingTicksRemaining = new Map<string, number>();
  private readonly speechBubbleUntilTick = new Map<string, number>();
  private readonly lastSentByAgent = new Map<
    string,
    { recipientId: string; text: string; simTime: number }
  >();
  private readonly recentRoomMessages: Array<{
    msg: AgentMessageRecord;
    zoneId: string | null;
    x: number;
    z: number;
  }> = [];
  private readonly zoneLastSpokenWallMs = new Map<string, number>();
  private readonly agentDiscoveries = new Map<string, Set<string>>();
  private readonly zoneDwellSeconds = new Map<string, Map<string, number>>();
  private retrievalCountThisRun = 0;
  private memoryAblation = false;
  private readonly scheduler: DecisionScheduler;
  private readonly budgetGuard: BudgetGuard;
  private readonly ruleEngine: RuleEngine;
  private weather: 'clear' | 'rain' | 'storm' = 'clear';
  private floodedZoneIds = new Set<string>();
  private entitiesDirty = false;
  private envDirty = false;

  constructor(
    initialConfig: WorldConfig,
    profiles: AgentProfile[],
    private readonly persistence: SimulationPersistence,
    seed = 42,
    options?: {
      openAiProvider?: DecisionProvider | null;
      budgetGuard?: BudgetGuard;
      maxConcurrency?: number;
      requestTimeoutMs?: number;
      initialRules?: EventRule[];
      memoryAblation?: boolean;
    }
  ) {
    this.config = structuredClone(initialConfig);
    this.profiles = structuredClone(profiles);
    this.seed = seed;
    this.memoryAblation = Boolean(options?.memoryAblation);
    this.runId = crypto.randomUUID();
    this.clock = new SimulationClock(
      this.config.clock.startSimSeconds,
      this.config.clock.simSecondsPerRealSecond
    );
    this.budgetGuard =
      options?.budgetGuard ??
      new BudgetGuard({
        paidAiEnabled: false,
        provider: 'local',
        model: 'local-utility-v1',
        maxCallsPerRun: 100,
        runBudgetMicroUsd: 1_000_000,
        totalBudgetMicroUsd: 5_000_000,
        estimatedCallMicroUsd: 1_000,
      });
    this.scheduler = new DecisionScheduler(
      new LocalDecisionProvider(this.seed),
      options?.openAiProvider ?? null,
      this.budgetGuard,
      options?.maxConcurrency ?? 2,
      options?.requestTimeoutMs ?? 12_000
    );
    this.ruleEngine = new RuleEngine(options?.initialRules ?? [], this.seed);
    this.entities = this.buildInitialEntities();
    this.grid = new OccupancyGrid(this.config, this.entities, this.navVersion);
    this.initAgents();
  }

  async initialize(): Promise<void> {
    await this.persistence.createRun({
      runId: this.runId,
      worldId: this.config.id,
      seed: this.seed,
      status: this.status,
      config: this.config,
      profiles: this.profiles,
    });
    await this.persistence.saveSnapshot(this.getSnapshot());
    await this.emitEvent('SYSTEM', 'runtime', 'RUN_INITIALIZED', {
      worldId: this.config.id,
      configVersion: this.config.configVersion,
      status: this.status,
    });
  }

  startLoop(): void {
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => {
      void this.stepTick();
    }, TICK_MS);
  }

  async stopLoop(): Promise<void> {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.status = 'STOPPED';
    await this.persistence.saveSnapshot(this.getSnapshot());
    await this.persistence.updateRunStatus(this.runId, 'STOPPED', true);
  }

  subscribe(fn: RealtimeBroadcastFn): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  enqueueCommand(cmd: SimulationCommand): CommandRecord {
    return this.commandQueue.enqueue(cmd);
  }

  getCommandRecord(id: string): CommandRecord | undefined {
    return this.commandQueue.getRecord(id);
  }

  getSnapshot(): WorldSnapshot {
    return {
      runId: this.runId,
      worldId: this.config.id,
      configVersion: this.config.configVersion,
      worldRevision: this.worldRevision,
      navVersion: this.navVersion,
      simTime: this.clock.simTime,
      speedMultiplier: this.clock.speedMultiplier,
      status: this.status,
      weather: this.weather,
      floodedZoneIds: Array.from(this.floodedZoneIds),
      config: structuredClone(this.config),
      entities: structuredClone(this.entities),
      agents: Array.from(this.agents.values()).map((a) => structuredClone(a)),
    };
  }

  getAgents(): AgentRuntimeState[] {
    return Array.from(this.agents.values()).map((a) => structuredClone(a));
  }

  getAgent(agentId: string): AgentRuntimeState | null {
    const agent = this.agents.get(agentId);
    return agent ? structuredClone(agent) : null;
  }

  getGrid(): OccupancyGrid {
    return this.grid;
  }

  getRunId(): string {
    return this.runId;
  }

  getStatus(): RuntimeStatus {
    return this.status;
  }

  getAgentProfiles(): AgentProfile[] {
    return structuredClone(this.profiles);
  }

  getAgentProfile(agentId: string): AgentProfile | null {
    const p = this.profiles.find((prof) => prof.id === agentId);
    return p ? structuredClone(p) : null;
  }

  getBudgetStatus(): BudgetStatus {
    return this.budgetGuard.getStatus();
  }

  getDecisionScheduler(): DecisionScheduler {
    return this.scheduler;
  }

  getRules(): EventRule[] {
    return this.ruleEngine.getRules();
  }

  previewRule(rule: EventRule): { matchingEntityIds: string[]; conditionPassIds: string[] } {
    return this.ruleEngine.previewRule(rule, {
      runId: this.runId,
      simTime: this.clock.simTime,
      weather: this.weather,
      entities: this.entities,
      zones: this.config.zones,
    });
  }

  getScheduledEffects(): ScheduledEffectRecord[] {
    return this.ruleEngine.getScheduledEffects();
  }

  async stepTick(forceAdvance = false): Promise<void> {
    this.tickCount++;
    const commands = this.commandQueue.drain(50);
    let dirty = false;

    for (const cmd of commands) {
      const changed = await this.handleCommand(cmd);
      if (changed) dirty = true;
    }

    // Clear expired speech bubbles
    for (const [agentId, untilTick] of this.speechBubbleUntilTick.entries()) {
      if (this.tickCount >= untilTick) {
        this.speechBubbleUntilTick.delete(agentId);
        const agent = this.agents.get(agentId);
        if (agent && agent.speechBubble !== null) {
          agent.speechBubble = null;
          dirty = true;
        }
      }
    }

    const shouldAdvance = this.status === 'RUNNING' || forceAdvance;
    if (shouldAdvance) {
      const prevSim = this.clock.simTime;
      const nextSim = this.clock.advance(REAL_DT_SECONDS);
      const simDt = Math.max(1, nextSim - prevSim);
      this.updateAllNeeds(simDt);
      if (this.tickCount % 20 === 0) {
        this.tickWorldTimers();
      }
      if (await this.processDueRuleEffects()) {
        dirty = true;
      }
      const moved = await this.advanceAgents(REAL_DT_SECONDS * this.clock.speedMultiplier);
      if (moved) dirty = true;
      if (this.status === 'RUNNING') {
        await this.scheduleEligibleDecisions();
      }
    }

    if (dirty || this.entitiesDirty || this.envDirty || (shouldAdvance && this.tickCount % 2 === 0)) {
      this.worldRevision++;
      const includeEntities = this.entitiesDirty;
      const includeEnv = this.envDirty;
      this.entitiesDirty = false;
      this.envDirty = false;
      this.broadcast({
        type: 'world.delta',
        runId: this.runId,
        sequence: ++this.realtimeSeq,
        worldRevision: this.worldRevision,
        navVersion: this.navVersion,
        simTime: this.clock.simTime,
        status: this.status,
        speedMultiplier: this.clock.speedMultiplier,
        ...(includeEnv
          ? { weather: this.weather, floodedZoneIds: Array.from(this.floodedZoneIds) }
          : {}),
        payload: {
          agents: this.getAgents(),
          ...(includeEntities ? { entities: structuredClone(this.entities) } : {}),
        },
      });
    }

    if (shouldAdvance && this.tickCount % 50 === 0) {
      await this.persistence.saveSnapshot(this.getSnapshot());
    }
  }

  private buildInitialEntities(): EntityRuntimeState[] {
    return this.config.entities.map((e) => ({
      id: e.id,
      assetId: e.assetId,
      name: e.name,
      type: e.type,
      zoneId: e.zoneId,
      transform: structuredClone(e.transform),
      footprint: structuredClone(e.footprint),
      tags: [...e.tags],
      capabilities: [...e.capabilities],
      properties: { ...e.properties },
      state: { ...e.initialState },
      interactionPoints: e.interactionPoints ? structuredClone(e.interactionPoints) : undefined,
      reservedByAgentId: null,
    }));
  }

  private initAgents(): void {
    this.agents.clear();
    this.taskGenerations.clear();
    this.recentActionKeys.clear();
    this.pendingDialogue.clear();
    this.pendingOperatorInteractions.clear();
    this.interactingTicksRemaining.clear();
    this.speechBubbleUntilTick.clear();
    this.lastSentByAgent.clear();

    for (const profile of this.profiles) {
      const walkable =
        resolveNearestWalkablePoint(this.grid, profile.spawn, 3) ?? profile.spawn;
      const zoneId = this.grid.findZoneAt(this.config.zones, walkable.x, walkable.z);
      this.taskGenerations.set(profile.id, 1);
      this.recentActionKeys.set(profile.id, []);
      this.agents.set(profile.id, {
        id: profile.id,
        displayName: profile.displayName,
        accentColor: profile.accentColor,
        spriteAssetId: profile.spriteAssetId,
        homeZoneId: profile.homeZoneId,
        x: walkable.x,
        z: walkable.z,
        facing: 0,
        zoneId,
        needs: { ...profile.initialNeeds },
        providerMode: profile.decision.mode,
        activeTask: null,
        speechBubble: null,
        lastDecision: null,
      });
    }
  }

  private async handleCommand(cmd: SimulationCommand): Promise<boolean> {
    switch (cmd.type) {
      case 'START':
      case 'RESUME': {
        this.status = 'RUNNING';
        await this.persistence.updateRunStatus(this.runId, 'RUNNING');
        await this.emitEvent('OPERATOR', 'operator', 'RUN_RESUMED', {
          simTime: this.clock.simTime,
        });
        this.broadcastRunChanged();
        this.commandQueue.markCompleted(cmd.id);
        this.broadcastCommandResult(cmd.id, 'COMPLETED');
        return true;
      }

      case 'PAUSE': {
        this.status = 'PAUSED';
        await this.persistence.updateRunStatus(this.runId, 'PAUSED');
        await this.emitEvent('OPERATOR', 'operator', 'RUN_PAUSED', {
          simTime: this.clock.simTime,
        });
        this.broadcastRunChanged();
        this.commandQueue.markCompleted(cmd.id);
        this.broadcastCommandResult(cmd.id, 'COMPLETED');
        return true;
      }

      case 'STEP': {
        this.clock.advance(REAL_DT_SECONDS);
        await this.advanceAgents(REAL_DT_SECONDS * this.clock.speedMultiplier);
        this.commandQueue.markCompleted(cmd.id);
        this.broadcastCommandResult(cmd.id, 'COMPLETED');
        return true;
      }

      case 'SET_SPEED': {
        this.clock.setSpeedMultiplier(cmd.speedMultiplier);
        this.broadcastRunChanged();
        this.commandQueue.markCompleted(cmd.id, {
          speedMultiplier: this.clock.speedMultiplier,
        });
        this.broadcastCommandResult(cmd.id, 'COMPLETED');
        return true;
      }

      case 'RESET': {
        this.status = 'PAUSED';
        this.scheduler.reset();
        this.ruleEngine.reset(this.seed);
        this.weather = 'clear';
        this.floodedZoneIds.clear();
        this.recentRoomMessages.length = 0;
        this.zoneLastSpokenWallMs.clear();
        this.agentDiscoveries.clear();
        this.zoneDwellSeconds.clear();
        this.retrievalCountThisRun = 0;
        await this.persistence.updateRunStatus(this.runId, 'COMPLETED', true);
        this.runId = crypto.randomUUID();
        this.eventSeq = 0;
        this.worldRevision = 1;
        this.navVersion = 1;
        this.clock.reset(this.config.clock.startSimSeconds);
        this.entities = this.buildInitialEntities();
        this.grid = new OccupancyGrid(this.config, this.entities, this.navVersion);
        this.initAgents();
        this.lastTrajectoryTick.clear();
        await this.persistence.createRun({
          runId: this.runId,
          worldId: this.config.id,
          seed: this.seed,
          status: this.status,
          config: this.config,
          profiles: this.profiles,
        });
        await this.persistence.saveSnapshot(this.getSnapshot());
        await this.emitEvent('OPERATOR', 'operator', 'RUN_RESET', {
          newRunId: this.runId,
        });
        this.broadcast({
          type: 'world.snapshot',
          serverVersion: '0.1.0',
          protocolVersion: 1,
          sequence: ++this.realtimeSeq,
          payload: this.getSnapshot(),
        });
        this.commandQueue.markCompleted(cmd.id, { runId: this.runId });
        this.broadcastCommandResult(cmd.id, 'COMPLETED');
        return true;
      }

      case 'MOVE_AGENT': {
        return this.handleMoveAgent(cmd);
      }

      case 'CANCEL_TASK': {
        return this.handleCancelTask(cmd);
      }

      case 'UPSERT_ENTITY': {
        return this.handleUpsertEntity(cmd);
      }

      case 'PATCH_ENTITY': {
        return this.handlePatchEntity(cmd);
      }

      case 'DELETE_ENTITY': {
        return this.handleDeleteEntity(cmd);
      }

      case 'TRIGGER_EVENT': {
        return this.handleTriggerEvent(cmd);
      }

      case 'UPSERT_RULE': {
        return this.handleUpsertRule(cmd);
      }

      case 'DECISION_RESULT': {
        return this.handleDecisionResult(cmd);
      }

      case 'PATCH_AGENT_PROFILE': {
        return this.handlePatchAgentProfile(cmd);
      }

      case 'SEND_OPERATOR_MESSAGE': {
        return this.handleSendOperatorMessage(cmd);
      }
    }
  }

  private async handleMoveAgent(
    cmd: Extract<SimulationCommand, { type: 'MOVE_AGENT' }>
  ): Promise<boolean> {
    const agent = this.agents.get(cmd.agentId);
    if (!agent) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      return false;
    }

    if (
      cmd.target.x < 0 ||
      cmd.target.x > this.config.bounds.width ||
      cmd.target.z < 0 ||
      cmd.target.z > this.config.bounds.depth
    ) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', 'Target is outside world bounds');
      this.broadcastCommandResult(cmd.id, 'REJECTED', 'Target is outside world bounds');
      return false;
    }

    const walkableTarget = resolveNearestWalkablePoint(this.grid, cmd.target, 2);
    if (!walkableTarget) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', 'Target location is blocked');
      this.broadcastCommandResult(cmd.id, 'REJECTED', 'Target location is blocked');
      return false;
    }

    if (cmd.mode === 'relocate') {
      if (agent.activeTask && (agent.activeTask.state === 'MOVING' || agent.activeTask.state === 'PLANNING' || agent.activeTask.state === 'INTERACTING')) {
        agent.activeTask.state = 'CANCELLED';
        agent.activeTask.finishedSimTime = this.clock.simTime;
        agent.activeTask.resultSummary = 'Cancelled by operator relocation';
        releaseEntityReservationsForAgent(this.entities, agent.id);
        this.interactingTicksRemaining.delete(agent.id);
        await this.persistence.upsertTask(agent.activeTask);
        agent.activeTask = null;
      }
      this.bumpTaskGeneration(agent.id);
      const from = { x: agent.x, z: agent.z };
      agent.x = walkableTarget.x;
      agent.z = walkableTarget.z;
      agent.zoneId = this.grid.findZoneAt(this.config.zones, agent.x, agent.z);
      await this.persistence.saveTrajectorySamples([
        {
          runId: this.runId,
          agentId: agent.id,
          taskId: null,
          simTime: this.clock.simTime,
          x: agent.x,
          z: agent.z,
          zoneId: agent.zoneId,
          sampleType: 'RELOCATE',
        },
      ]);
      await this.emitEvent('OPERATOR', 'operator', 'OPERATOR_RELOCATION', {
        agentId: agent.id,
        from,
        to: walkableTarget,
      });
      this.commandQueue.markCompleted(cmd.id, { mode: 'relocate', target: walkableTarget });
      this.broadcastCommandResult(cmd.id, 'COMPLETED');
      return true;
    }

    const path = findPathAStar(this.grid, { x: agent.x, z: agent.z }, walkableTarget);
    if (path.status === 'NO_PATH' || path.status === 'INVALID_START' || path.status === 'INVALID_TARGET') {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Navigation failed: ${path.status}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Navigation failed: ${path.status}`);
      return false;
    }

    if (agent.activeTask && (agent.activeTask.state === 'MOVING' || agent.activeTask.state === 'PLANNING' || agent.activeTask.state === 'INTERACTING')) {
      agent.activeTask.state = 'CANCELLED';
      agent.activeTask.finishedSimTime = this.clock.simTime;
      agent.activeTask.resultSummary = 'Superseded by new move command';
      releaseEntityReservationsForAgent(this.entities, agent.id);
      this.interactingTicksRemaining.delete(agent.id);
      await this.persistence.upsertTask(agent.activeTask);
    }
    this.bumpTaskGeneration(agent.id);

    const taskId = crypto.randomUUID();
    const task: AgentTaskSummary = {
      id: taskId,
      runId: this.runId,
      agentId: agent.id,
      action: 'MOVE_TO',
      targetType: 'POINT',
      targetPoint: walkableTarget,
      state: path.status === 'ALREADY_THERE' ? 'COMPLETED' : 'MOVING',
      navVersion: path.navVersion,
      waypoints: path.waypoints,
      waypointIndex: path.waypoints.length > 1 ? 1 : 0,
      createdSimTime: this.clock.simTime,
      startedSimTime: this.clock.simTime,
      finishedSimTime: path.status === 'ALREADY_THERE' ? this.clock.simTime : undefined,
      resultSummary: path.status === 'ALREADY_THERE' ? 'Already at target' : undefined,
    };

    await this.persistence.upsertTask(task);
    await this.emitEvent('OPERATOR', 'operator', 'PATH_PLANNED', {
      agentId: agent.id,
      taskId,
      navVersion: path.navVersion,
      distanceMeters: path.distanceMeters,
      waypointCount: path.waypoints.length,
    });

    if (task.state === 'COMPLETED') {
      agent.activeTask = null;
      await this.emitEvent('AGENT', agent.id, 'TASK_COMPLETED', {
        agentId: agent.id,
        taskId,
        action: 'MOVE_TO',
      });
    } else {
      agent.activeTask = task;
      await this.persistence.saveTrajectorySamples([
        {
          runId: this.runId,
          agentId: agent.id,
          taskId,
          simTime: this.clock.simTime,
          x: agent.x,
          z: agent.z,
          zoneId: agent.zoneId,
          sampleType: 'START',
        },
      ]);
      await this.emitEvent('AGENT', agent.id, 'TASK_STARTED', {
        agentId: agent.id,
        taskId,
        action: 'MOVE_TO',
        target: walkableTarget,
      });
    }

    this.commandQueue.markCompleted(cmd.id, { taskId, pathStatus: path.status });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handleCancelTask(
    cmd: Extract<SimulationCommand, { type: 'CANCEL_TASK' }>
  ): Promise<boolean> {
    const agent = this.agents.get(cmd.agentId);
    if (!agent) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      return false;
    }

    if (!agent.activeTask) {
      this.commandQueue.markCompleted(cmd.id, { cancelled: false });
      this.broadcastCommandResult(cmd.id, 'COMPLETED');
      return false;
    }

    const task = agent.activeTask;
    task.state = 'CANCELLED';
    task.finishedSimTime = this.clock.simTime;
    task.resultSummary = 'Cancelled by operator';
    agent.activeTask = null;
    releaseEntityReservationsForAgent(this.entities, agent.id);
    this.interactingTicksRemaining.delete(agent.id);
    this.bumpTaskGeneration(agent.id);
    await this.persistence.upsertTask(task);
    await this.emitEvent('OPERATOR', 'operator', 'TASK_CANCELLED', {
      agentId: agent.id,
      taskId: task.id,
    });
    this.commandQueue.markCompleted(cmd.id, { cancelled: true, taskId: task.id });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handleUpsertEntity(
    cmd: Extract<SimulationCommand, { type: 'UPSERT_ENTITY' }>
  ): Promise<boolean> {
    const req = cmd.payload;
    if (req.expectedConfigVersion !== this.config.configVersion) {
      const msg = `Config version conflict: expected ${req.expectedConfigVersion}, current ${this.config.configVersion}`;
      this.commandQueue.markFailed(cmd.id, 'REJECTED', msg);
      this.broadcastCommandResult(cmd.id, 'REJECTED', msg);
      return false;
    }

    const entityId = req.id ?? `entity_${crypto.randomUUID().slice(0, 8)}`;
    const entityDef = {
      id: entityId,
      assetId: req.assetId,
      name: req.name,
      type: req.type,
      zoneId: req.zoneId,
      transform: req.transform,
      footprint: req.footprint,
      tags: req.tags,
      capabilities: req.capabilities,
      properties: req.properties,
      initialState: req.initialState,
    };

    const existingIdx = this.config.entities.findIndex((e) => e.id === entityId);
    if (existingIdx >= 0) {
      this.config.entities[existingIdx] = entityDef;
    } else {
      this.config.entities.push(entityDef);
    }

    this.config.configVersion++;
    await this.persistence.saveWorldConfig(this.config);

    const runtimeEntity: EntityRuntimeState = {
      ...structuredClone(entityDef),
      state: { ...entityDef.initialState },
      reservedByAgentId: null,
    };
    const rtIdx = this.entities.findIndex((e) => e.id === entityId);
    if (rtIdx >= 0) {
      this.entities[rtIdx] = runtimeEntity;
    } else {
      this.entities.push(runtimeEntity);
    }

    await this.rebuildGridAndReplan();
    await this.emitEvent('OPERATOR', 'operator', 'ENTITY_ADDED', {
      entityId,
      name: entityDef.name,
      navVersion: this.navVersion,
    });
    this.broadcast({
      type: 'world.snapshot',
      serverVersion: '0.1.0',
      protocolVersion: 1,
      sequence: ++this.realtimeSeq,
      payload: this.getSnapshot(),
    });
    this.commandQueue.markCompleted(cmd.id, { entityId, configVersion: this.config.configVersion });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handleDeleteEntity(
    cmd: Extract<SimulationCommand, { type: 'DELETE_ENTITY' }>
  ): Promise<boolean> {
    if (cmd.expectedConfigVersion !== this.config.configVersion) {
      const msg = `Config version conflict: expected ${cmd.expectedConfigVersion}, current ${this.config.configVersion}`;
      this.commandQueue.markFailed(cmd.id, 'REJECTED', msg);
      this.broadcastCommandResult(cmd.id, 'REJECTED', msg);
      return false;
    }

    const idx = this.config.entities.findIndex((e) => e.id === cmd.entityId);
    if (idx < 0) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Entity not found: ${cmd.entityId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Entity not found: ${cmd.entityId}`);
      return false;
    }

    this.config.entities.splice(idx, 1);
    this.entities = this.entities.filter((e) => e.id !== cmd.entityId);
    this.config.configVersion++;
    await this.persistence.saveWorldConfig(this.config);
    await this.rebuildGridAndReplan();
    await this.emitEvent('OPERATOR', 'operator', 'ENTITY_DELETED', {
      entityId: cmd.entityId,
      navVersion: this.navVersion,
    });
    this.broadcast({
      type: 'world.snapshot',
      serverVersion: '0.1.0',
      protocolVersion: 1,
      sequence: ++this.realtimeSeq,
      payload: this.getSnapshot(),
    });
    this.commandQueue.markCompleted(cmd.id, { configVersion: this.config.configVersion });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handlePatchEntity(
    cmd: Extract<SimulationCommand, { type: 'PATCH_ENTITY' }>
  ): Promise<boolean> {
    const req = cmd.payload;
    if (req.expectedConfigVersion !== this.config.configVersion) {
      const msg = `Config version conflict: expected ${req.expectedConfigVersion}, current ${this.config.configVersion}`;
      this.commandQueue.markFailed(cmd.id, 'REJECTED', msg);
      this.broadcastCommandResult(cmd.id, 'REJECTED', msg);
      return false;
    }

    const cfgEnt = this.config.entities.find((e) => e.id === cmd.entityId);
    const rtEnt = this.entities.find((e) => e.id === cmd.entityId);
    if (!cfgEnt || !rtEnt) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Entity not found: ${cmd.entityId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Entity not found: ${cmd.entityId}`);
      return false;
    }

    if (req.name !== undefined) {
      cfgEnt.name = req.name;
      rtEnt.name = req.name;
    }
    if (req.zoneId !== undefined) {
      cfgEnt.zoneId = req.zoneId;
      rtEnt.zoneId = req.zoneId;
    }
    if (req.transform) {
      cfgEnt.transform = { ...cfgEnt.transform, ...req.transform };
      rtEnt.transform = { ...rtEnt.transform, ...req.transform };
    }
    if (req.footprint) {
      cfgEnt.footprint = { ...cfgEnt.footprint, ...req.footprint };
      rtEnt.footprint = { ...rtEnt.footprint, ...req.footprint };
    }
    if (req.tags) {
      cfgEnt.tags = [...req.tags];
      rtEnt.tags = [...req.tags];
    }
    if (req.capabilities) {
      cfgEnt.capabilities = [...req.capabilities];
      rtEnt.capabilities = [...req.capabilities];
    }
    if (req.state) {
      rtEnt.state = { ...rtEnt.state, ...req.state };
    }

    this.config.configVersion++;
    await this.persistence.saveWorldConfig(this.config);
    await this.rebuildGridAndReplan();
    this.entitiesDirty = true;
    await this.emitEvent('OPERATOR', 'operator', 'ENTITY_MOVED', {
      entityId: cmd.entityId,
      configVersion: this.config.configVersion,
      navVersion: this.navVersion,
    });
    this.commandQueue.markCompleted(cmd.id, { configVersion: this.config.configVersion });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handleTriggerEvent(
    cmd: Extract<SimulationCommand, { type: 'TRIGGER_EVENT' }>
  ): Promise<boolean> {
    const { type, payload } = cmd.payload;

    if (type === 'WEATHER_CHANGED') {
      const nextWeather = payload.weather ?? 'clear';
      this.weather = nextWeather;
      this.envDirty = true;
      const ev = await this.emitEvent('OPERATOR', 'operator', 'WEATHER_CHANGED', {
        weather: nextWeather,
      });
      const scheduled = this.ruleEngine.onWorldEvent(
        'WEATHER_CHANGED',
        { weather: nextWeather },
        ev.id,
        {
          runId: this.runId,
          simTime: this.clock.simTime,
          weather: this.weather,
          entities: this.entities,
          zones: this.config.zones,
        }
      );
      for (const s of scheduled) {
        await this.persistence.saveScheduledEffect(s);
      }
      if (nextWeather === 'storm') {
        await this.triggerDisasterAlert(
          'Severe storm outside! Thunder and strong wind are rattling the windows—close any open windows and check on everyone!',
          18
        );
      }
      this.commandQueue.markCompleted(cmd.id, { weather: nextWeather, scheduled: scheduled.length });
      this.broadcastCommandResult(cmd.id, 'COMPLETED');
      return true;
    }

    if (type === 'FLOOD_ZONE') {
      const zoneIds = payload.zoneIds && payload.zoneIds.length > 0 ? payload.zoneIds : ['garden'];
      const candidateFlooded = new Set(this.floodedZoneIds);
      for (const z of zoneIds) candidateFlooded.add(z);

      const candidateGrid = new OccupancyGrid(
        this.config,
        this.entities,
        this.navVersion + 1,
        undefined,
        candidateFlooded
      );

      // Mandatory safety invariant: reject atomically if no safe indoor walkable cell remains
      const safeCell = findAnySafeWalkableCell(this.config, candidateGrid);
      if (!safeCell) {
        const msg = 'Safety invariant: cannot block all safe zones';
        this.commandQueue.markFailed(cmd.id, 'REJECTED', msg);
        this.broadcastCommandResult(cmd.id, 'REJECTED', msg);
        return false;
      }

      this.floodedZoneIds = candidateFlooded;
      this.envDirty = true;
      await this.rebuildGridAndReplan();

      const relocations = relocateStrandedAgents(
        this.agents.values(),
        this.config,
        this.grid,
        `Flooded zone(s): ${zoneIds.join(', ')}`
      );
      for (const reloc of relocations) {
        const ag = this.agents.get(reloc.agentId);
        if (ag) {
          ag.needs = {
            ...ag.needs,
            comfort: Math.max(10, Number((ag.needs.comfort - 35).toFixed(2))),
            energy: Math.max(15, Number((ag.needs.energy - 8).toFixed(2))),
          };
        }
        if (ag?.activeTask) {
          ag.activeTask.state = 'CANCELLED';
          ag.activeTask.finishedSimTime = this.clock.simTime;
          ag.activeTask.resultSummary = 'Cancelled by safety relocation';
          await this.persistence.upsertTask(ag.activeTask);
          ag.activeTask = null;
          this.interactingTicksRemaining.delete(ag.id);
          this.bumpTaskGeneration(ag.id);
        }
        await this.persistence.saveTrajectorySamples([
          {
            runId: this.runId,
            agentId: reloc.agentId,
            taskId: null,
            simTime: this.clock.simTime,
            x: reloc.to.x,
            z: reloc.to.z,
            zoneId: reloc.toZoneId,
            sampleType: 'RELOCATE',
          },
        ]);
        const relocEv = await this.emitEvent('SYSTEM', 'safety', 'SAFETY_RELOCATION', { ...reloc });
        await this.recordScopedMemoryAndConsolidate(
          {
            id: crypto.randomUUID(),
            runId: this.runId,
            ownerAgentId: reloc.agentId,
            kind: 'EPISODIC',
            sourceType: 'OBSERVATION',
            sourceEventId: relocEv.id,
            sourceAgentId: null,
            entityIds: [],
            tags: ['flood', 'hazard', 'relocated', ...zoneIds],
            summary: `Flooded ${zoneIds.join(', ')} blocked path and forced relocation to ${reloc.toZoneId}.`,
            facts: { floodedZoneIds: zoneIds, toZoneId: reloc.toZoneId },
            importance: 0.9,
            confidence: 1.0,
            simTime: this.clock.simTime,
            createdAt: new Date().toISOString(),
            archived: false,
          },
          relocEv.id
        );
      }

      await this.emitEvent('OPERATOR', 'operator', 'FLOOD_ZONE', {
        zoneIds,
        relocations: relocations.length,
      });
      await this.triggerDisasterAlert(
        `EMERGENCY: Water is flooding into ${zoneIds.join(', ')}! Stay out of flooded rooms, warn housemates, and check the house!`,
        25
      );
      this.commandQueue.markCompleted(cmd.id, { floodedZoneIds: Array.from(this.floodedZoneIds), relocations: relocations.length });
      this.broadcastCommandResult(cmd.id, 'COMPLETED');
      return true;
    }

    if (type === 'CLEAR_FLOOD') {
      const zoneIds = payload.zoneIds ?? [];
      if (zoneIds.length === 0) {
        this.floodedZoneIds.clear();
      } else {
        for (const z of zoneIds) this.floodedZoneIds.delete(z);
      }
      this.envDirty = true;
      await this.rebuildGridAndReplan();
      await this.emitEvent('OPERATOR', 'operator', 'CLEAR_FLOOD', {
        floodedZoneIds: Array.from(this.floodedZoneIds),
      });
      this.commandQueue.markCompleted(cmd.id, { floodedZoneIds: Array.from(this.floodedZoneIds) });
      this.broadcastCommandResult(cmd.id, 'COMPLETED');
      return true;
    }

    return false;
  }

  private async handleUpsertRule(
    cmd: Extract<SimulationCommand, { type: 'UPSERT_RULE' }>
  ): Promise<boolean> {
    const saved = this.ruleEngine.upsertRule(cmd.rule);
    await this.persistence.saveRule(this.config.id, saved);
    await this.emitEvent('OPERATOR', 'operator', 'RULE_UPDATED', {
      ruleId: saved.id,
      version: saved.version,
      enabled: saved.enabled,
    });
    this.commandQueue.markCompleted(cmd.id, { ruleId: saved.id, version: saved.version });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async processDueRuleEffects(): Promise<boolean> {
    const outcomes = this.ruleEngine.processDueEffects({
      runId: this.runId,
      simTime: this.clock.simTime,
      weather: this.weather,
      entities: this.entities,
      zones: this.config.zones,
    });
    if (outcomes.length === 0) return false;

    for (const outcome of outcomes) {
      const sched = this.ruleEngine
        .getScheduledEffects()
        .find((s) => s.id === outcome.scheduledId);
      if (sched) await this.persistence.saveScheduledEffect(sched);

      if (outcome.status === 'SKIPPED') {
        const skipEv = await this.emitEvent('RULE', outcome.ruleId, 'RULE_EFFECT_SKIPPED', {
          ruleId: outcome.ruleId,
          targetId: outcome.targetId,
          reason: outcome.skipReason,
        });
        const targetEntity = this.entities.find((e) => e.id === outcome.targetId);
        if (targetEntity && targetEntity.type === 'window' && targetEntity.state.open === false && this.weather === 'storm') {
          for (const ag of this.agents.values()) {
            const prof = this.profiles.find((p) => p.id === ag.id);
            const dist = Math.hypot(targetEntity.transform.x - ag.x, targetEntity.transform.z - ag.z);
            const witnessed = ag.zoneId === targetEntity.zoneId || (prof && dist <= prof.perception.radiusMeters);
            if (!witnessed) continue;
            await this.recordScopedMemoryAndConsolidate(
              {
                id: crypto.randomUUID(),
                runId: this.runId,
                ownerAgentId: ag.id,
                kind: 'PROCEDURAL',
                sourceType: 'OBSERVATION',
                sourceEventId: skipEv.id,
                sourceAgentId: null,
                entityIds: [targetEntity.id],
                tags: ['window', 'storm', 'closed', 'prevented', 'fragile'],
                summary: `Observed ${targetEntity.name} stayed intact during storm while closed.`,
                facts: { weather: this.weather, objectOpen: false, condition: targetEntity.state.condition ?? 100 },
                importance: 0.85,
                confidence: 1.0,
                simTime: this.clock.simTime,
                createdAt: new Date().toISOString(),
                archived: false,
              },
              skipEv.id
            );
          }
        }
      } else if (outcome.damageApplied) {
        this.entitiesDirty = true;
        const dmgEv = await this.emitEvent('RULE', outcome.ruleId, 'OBJECT_DAMAGED', {
          ruleId: outcome.ruleId,
          ruleVersion: outcome.ruleVersion,
          entityId: outcome.damageApplied.entityId,
          before: outcome.damageApplied.before,
          after: outcome.damageApplied.after,
        });
        const damagedEntity = this.entities.find((e) => e.id === outcome.damageApplied?.entityId);
        if (damagedEntity) {
          for (const ag of this.agents.values()) {
            const prof = this.profiles.find((p) => p.id === ag.id);
            const dist = Math.hypot(damagedEntity.transform.x - ag.x, damagedEntity.transform.z - ag.z);
            const directlyWitnessed = ag.zoneId === damagedEntity.zoneId || (prof && dist <= prof.perception.radiusMeters);
            if (!directlyWitnessed) continue;
            const mem = createWindowDamageMemory({
              runId: this.runId,
              ownerAgentId: ag.id,
              sourceEventId: dmgEv.id,
              entity: damagedEntity,
              weather: this.weather,
              before: outcome.damageApplied.before,
              after: outcome.damageApplied.after,
              simTime: this.clock.simTime,
              directlyWitnessedWeather: true,
            });
            await this.recordScopedMemoryAndConsolidate(mem, dmgEv.id);
          }
        }
      } else if (outcome.stateChanged) {
        this.entitiesDirty = true;
        await this.emitEvent('RULE', outcome.ruleId, 'OBJECT_STATE_CHANGED', {
          ruleId: outcome.ruleId,
          entityId: outcome.stateChanged.entityId,
          field: outcome.stateChanged.field,
          value: outcome.stateChanged.value,
        });
      }
    }
    return true;
  }

  private async rebuildGridAndReplan(): Promise<void> {
    this.navVersion++;
    this.grid = new OccupancyGrid(
      this.config,
      this.entities,
      this.navVersion,
      undefined,
      this.floodedZoneIds
    );

    for (const agent of this.agents.values()) {
      const task = agent.activeTask;
      if (!task || task.state !== 'MOVING' || !task.targetPoint) continue;

      // Check if any remaining waypoint cell is now blocked
      let needsReplan = false;
      for (let i = task.waypointIndex; i < task.waypoints.length; i++) {
        const wp = task.waypoints[i];
        const cell = this.grid.worldToCell(wp.x, wp.z);
        if (!this.grid.isWalkable(cell.col, cell.row)) {
          needsReplan = true;
          break;
        }
      }

      if (!needsReplan) continue;

      const startPoint =
        resolveNearestWalkablePoint(this.grid, { x: agent.x, z: agent.z }, 2) ?? {
          x: agent.x,
          z: agent.z,
        };
      const replanned = findPathAStar(this.grid, startPoint, task.targetPoint);

      if (replanned.status === 'FOUND' || replanned.status === 'ALREADY_THERE') {
        task.navVersion = replanned.navVersion;
        task.waypoints = replanned.waypoints;
        task.waypointIndex = replanned.waypoints.length > 1 ? 1 : 0;
        await this.emitEvent('SYSTEM', 'navigation', 'PATH_REPLANNED', {
          agentId: agent.id,
          taskId: task.id,
          navVersion: this.navVersion,
          waypointCount: task.waypoints.length,
        });
        await this.persistence.saveTrajectorySamples([
          {
            runId: this.runId,
            agentId: agent.id,
            taskId: task.id,
            simTime: this.clock.simTime,
            x: agent.x,
            z: agent.z,
            zoneId: agent.zoneId,
            sampleType: 'REPLAN',
          },
        ]);
      } else {
        task.state = 'FAILED';
        task.failureCode = replanned.status;
        task.finishedSimTime = this.clock.simTime;
        task.resultSummary = 'Route blocked by topology change';
        agent.activeTask = null;
        await this.persistence.upsertTask(task);
        await this.emitEvent('SYSTEM', 'navigation', 'TASK_FAILED', {
          agentId: agent.id,
          taskId: task.id,
          reason: replanned.status,
        });
      }
    }
  }

  private bumpTaskGeneration(agentId: string): number {
    const next = (this.taskGenerations.get(agentId) ?? 1) + 1;
    this.taskGenerations.set(agentId, next);
    return next;
  }

  private async handleDecisionResult(
    cmd: Extract<SimulationCommand, { type: 'DECISION_RESULT' }>
  ): Promise<boolean> {
    const { result, trigger } = cmd;
    const { input } = result;
    let selectedCandidate = result.selectedCandidate;
    const agent = this.agents.get(input.agentId);

    // Reject stale async results (wrong run, superseded task generation, or already busy)
    const currentGen = this.taskGenerations.get(input.agentId) ?? 1;
    if (
      !agent ||
      input.runId !== this.runId ||
      input.taskGeneration !== currentGen ||
      agent.activeTask !== null
    ) {
      const reason =
        input.runId !== this.runId
          ? 'Stale runId'
          : input.taskGeneration !== currentGen
          ? 'Stale taskGeneration'
          : 'Agent already busy';
      const rejectedRecord = buildDecisionRecord({
        result,
        trigger,
        simTime: this.clock.simTime,
        statusOverride: 'REJECTED',
        rejectionReason: reason,
      });
      await this.persistence.saveDecision(rejectedRecord);
      await this.emitEvent('SYSTEM', 'decision', 'DECISION_REJECTED', {
        agentId: input.agentId,
        decisionId: input.decisionId,
        reason,
      });
      this.commandQueue.markFailed(cmd.id, 'REJECTED', reason);
      return false;
    }

    // Enforce strict room turn-taking even if two async LLM calls resolved at the same moment
    if (selectedCandidate.action === 'COMMUNICATE') {
      const nowMs = Date.now();
      const zoneBusy =
        agent.zoneId !== null &&
        (nowMs - (this.zoneLastSpokenWallMs.get(agent.zoneId) ?? 0) < 3500 ||
          Array.from(this.agents.values()).some(
            (other) =>
              other.id !== agent.id &&
              other.activeTask?.action === 'COMMUNICATE' &&
              (other.zoneId === agent.zoneId ||
                Math.hypot(other.x - agent.x, other.z - agent.z) <= 8)
          ));
      if (zoneBusy) {
        const fallback =
          input.candidateActions
            .filter((c) => c.action !== 'COMMUNICATE')
            .sort((a, b) => b.score.total - a.score.total)[0] ?? null;
        if (fallback) {
          selectedCandidate = fallback;
          result.selectedCandidate = fallback;
          result.outcome.proposal.candidateId = fallback.candidateId;
          result.outcome.proposal.dialogue = null;
          result.outcome.proposal.rationale = `${fallback.summary} (waiting turn to speak)`;
        }
      }
    }

    const record = buildDecisionRecord({
      result,
      trigger,
      simTime: this.clock.simTime,
    });
    await this.persistence.saveDecision(record);
    if (result.fallbackReason) {
      await this.emitEvent('SYSTEM', 'decision', 'PROVIDER_FALLBACK', {
        agentId: agent.id,
        decisionId: record.id,
        reason: result.fallbackReason,
      });
    }

    agent.lastDecision = {
      action: record.action,
      providerActual: record.providerActual,
      rationale: record.rationale,
      simTime: record.simTime,
    };
    this.broadcast({
      type: 'agent.decision',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: record,
    });

    // Track recent action for repetition penalty
    const actionKey = selectedCandidate.targetId
      ? `${selectedCandidate.action}:${selectedCandidate.targetId}`
      : selectedCandidate.action;
    const recent = this.recentActionKeys.get(agent.id) ?? [];
    recent.push(actionKey);
    if (recent.length > 6) recent.shift();
    this.recentActionKeys.set(agent.id, recent);

    // Plan path for the chosen candidate
    let waypoints: Array<{ x: number; z: number }> = [];
    let targetPoint = selectedCandidate.targetPoint;
    let navVer = this.navVersion;

    if (selectedCandidate.action === 'WAIT') {
      const taskId = crypto.randomUUID();
      agent.activeTask = {
        id: taskId,
        runId: this.runId,
        agentId: agent.id,
        action: 'WAIT',
        targetType: 'NONE',
        state: 'INTERACTING',
        navVersion: this.navVersion,
        waypoints: [],
        waypointIndex: 0,
        createdSimTime: this.clock.simTime,
        startedSimTime: this.clock.simTime,
      };
      this.interactingTicksRemaining.set(agent.id, 15);
      await this.persistence.upsertTask(agent.activeTask);
      this.commandQueue.markCompleted(cmd.id, { taskId });
      return true;
    }

    if (selectedCandidate.targetType === 'ENTITY' && selectedCandidate.targetId) {
      const entity = this.entities.find((e) => e.id === selectedCandidate.targetId);
      if (!entity) {
        this.commandQueue.markFailed(cmd.id, 'FAILED', 'Target entity missing');
        return false;
      }
      if (selectedCandidate.action === 'REST') {
        if (entity.reservedByAgentId && entity.reservedByAgentId !== agent.id) {
          this.commandQueue.markFailed(cmd.id, 'REJECTED', 'Rest target already reserved');
          return false;
        }
        entity.reservedByAgentId = agent.id;
        entity.state.occupiedBy = agent.id;
      }
      const resolved = findEntityInteractionPath(
        this.grid,
        { x: agent.x, z: agent.z },
        entity
      );
      if (!resolved) {
        releaseEntityReservationsForAgent(this.entities, agent.id);
        this.commandQueue.markFailed(cmd.id, 'FAILED', 'Entity unreachable');
        return false;
      }
      targetPoint = this.findFreeSpotNear(resolved.point, agent.id);
      const freePath = findPathAStar(this.grid, { x: agent.x, z: agent.z }, targetPoint);
      waypoints =
        freePath.status === 'FOUND' || freePath.status === 'ALREADY_THERE'
          ? freePath.waypoints
          : resolved.path.waypoints;
      navVer = resolved.path.navVersion;
    } else if (selectedCandidate.targetType === 'ZONE' && selectedCandidate.targetId) {
      const zone = this.config.zones.find((z) => z.id === selectedCandidate.targetId);
      const basePt = zone ? findZoneWalkablePoint(this.grid, zone) : null;
      if (!basePt) {
        this.commandQueue.markFailed(cmd.id, 'FAILED', 'Zone unreachable');
        return false;
      }
      const offset = agentCircleOffset(agent.id, 0.9);
      const rawPt =
        resolveNearestWalkablePoint(
          this.grid,
          { x: basePt.x + offset.dx, z: basePt.z + offset.dz },
          2
        ) ?? basePt;
      const zonePt = this.findFreeSpotNear(rawPt, agent.id);
      const path = findPathAStar(this.grid, { x: agent.x, z: agent.z }, zonePt);
      if (path.status !== 'FOUND' && path.status !== 'ALREADY_THERE') {
        this.commandQueue.markFailed(cmd.id, 'FAILED', `Zone path ${path.status}`);
        return false;
      }
      targetPoint = zonePt;
      waypoints = path.waypoints;
      navVer = path.navVersion;
    } else if (selectedCandidate.targetType === 'AGENT' && selectedCandidate.targetId) {
      const other = this.agents.get(selectedCandidate.targetId);
      if (!other) {
        this.commandQueue.markFailed(cmd.id, 'FAILED', 'Target agent missing');
        return false;
      }
      const offset = agentCircleOffset(agent.id, 1.0);
      const rawNear =
        resolveNearestWalkablePoint(
          this.grid,
          { x: other.x + offset.dx, z: other.z + offset.dz },
          2
        ) ?? resolveNearestWalkablePoint(this.grid, { x: other.x, z: other.z }, 2);
      const nearPt = rawNear ? this.findFreeSpotNear(rawNear, agent.id) : null;
      if (!nearPt) {
        this.commandQueue.markFailed(cmd.id, 'FAILED', 'Target agent unreachable');
        return false;
      }
      const path = findPathAStar(this.grid, { x: agent.x, z: agent.z }, nearPt);
      if (path.status !== 'FOUND' && path.status !== 'ALREADY_THERE') {
        this.commandQueue.markFailed(cmd.id, 'FAILED', `Agent path ${path.status}`);
        return false;
      }
      targetPoint = nearPt;
      waypoints = path.waypoints;
      navVer = path.navVersion;
    }

    const taskId = crypto.randomUUID();
    const alreadyThere = waypoints.length <= 1;
    const task: AgentTaskSummary = {
      id: taskId,
      runId: this.runId,
      agentId: agent.id,
      action: selectedCandidate.action,
      targetType: selectedCandidate.targetType,
      targetId: selectedCandidate.targetId,
      targetPoint,
      state: alreadyThere ? 'INTERACTING' : 'MOVING',
      navVersion: navVer,
      waypoints,
      waypointIndex: waypoints.length > 1 ? 1 : 0,
      createdSimTime: this.clock.simTime,
      startedSimTime: this.clock.simTime,
    };

    agent.activeTask = task;
    this.pendingDialogue.set(agent.id, result.outcome.proposal.dialogue);
    if (alreadyThere) {
      this.interactingTicksRemaining.set(agent.id, this.getInteractionTicks(task));
    }

    await this.persistence.upsertTask(task);
    await this.emitEvent('AGENT', agent.id, 'TASK_STARTED', {
      agentId: agent.id,
      taskId,
      action: task.action,
      targetId: task.targetId,
      provider: record.providerActual,
    });
    this.commandQueue.markCompleted(cmd.id, { taskId });
    return true;
  }

  private async handlePatchAgentProfile(
    cmd: Extract<SimulationCommand, { type: 'PATCH_AGENT_PROFILE' }>
  ): Promise<boolean> {
    const profile = this.profiles.find((p) => p.id === cmd.agentId);
    const agent = this.agents.get(cmd.agentId);
    if (!profile || !agent) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      return false;
    }
    if (cmd.payload.expectedProfileVersion !== profile.profileVersion) {
      const msg = `Profile version conflict: expected ${cmd.payload.expectedProfileVersion}, current ${profile.profileVersion}`;
      this.commandQueue.markFailed(cmd.id, 'REJECTED', msg);
      this.broadcastCommandResult(cmd.id, 'REJECTED', msg);
      return false;
    }

    if (cmd.payload.identity !== undefined) profile.identity = cmd.payload.identity;
    if (cmd.payload.traits) {
      profile.traits = { ...profile.traits, ...cmd.payload.traits };
    }
    if (cmd.payload.decision) {
      profile.decision = { ...profile.decision, ...cmd.payload.decision };
      agent.providerMode = profile.decision.mode;
    }
    profile.profileVersion++;
    await this.persistence.saveAgentProfile(profile);
    await this.emitEvent('OPERATOR', 'operator', 'AGENT_PROFILE_UPDATED', {
      agentId: profile.id,
      profileVersion: profile.profileVersion,
    });
    this.commandQueue.markCompleted(cmd.id, { profileVersion: profile.profileVersion });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async handleSendOperatorMessage(
    cmd: Extract<SimulationCommand, { type: 'SEND_OPERATOR_MESSAGE' }>
  ): Promise<boolean> {
    const agent = this.agents.get(cmd.agentId);
    if (!agent) {
      this.commandQueue.markFailed(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      this.broadcastCommandResult(cmd.id, 'REJECTED', `Unknown agent: ${cmd.agentId}`);
      return false;
    }

    const msg: AgentMessageRecord = {
      id: crypto.randomUUID(),
      runId: this.runId,
      senderId: 'operator',
      senderName: cmd.senderName,
      recipientId: agent.id,
      text: cmd.text,
      simTime: this.clock.simTime,
      createdAt: new Date().toISOString(),
    };
    await this.persistence.saveMessage(msg);
    agent.speechBubble = `Heard ${cmd.senderName}: "${cmd.text.slice(0, 48)}"`;
    this.speechBubbleUntilTick.set(agent.id, this.tickCount + 35);
    this.scheduler.triggerNow(agent.id);
    await this.emitEvent('OPERATOR', 'operator', 'MESSAGE_DELIVERED', {
      senderId: 'operator',
      recipientId: agent.id,
      text: cmd.text,
    });
    this.broadcast({
      type: 'agent.message',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: msg,
    });

    const parsedCommand = parseOperatorCommand(
      cmd.text,
      this.config.zones,
      Array.from(this.agents.values()),
      agent.id
    );
    if (parsedCommand) {
      await this.applyParsedOperatorCommand(agent, parsedCommand);
    }

    this.commandQueue.markCompleted(cmd.id, {
      messageId: msg.id,
      parsedCommand: parsedCommand?.kind ?? null,
    });
    this.broadcastCommandResult(cmd.id, 'COMPLETED');
    return true;
  }

  private async applyParsedOperatorCommand(
    agent: AgentRuntimeState,
    parsed: ParsedOperatorCommand
  ): Promise<void> {
    if (parsed.kind === 'MOVE_TO_ZONE') {
      const zone = this.config.zones.find((z) => z.id === parsed.zoneId);
      if (!zone) return;
      const targetPoint = {
        x: (zone.bounds.minX + zone.bounds.maxX) / 2,
        z: (zone.bounds.minZ + zone.bounds.maxZ) / 2,
      };
      const started = await this.startOperatorWalkToPoint(
        agent,
        targetPoint,
        `Going to ${parsed.zoneName}`
      );
      if (started) {
        agent.speechBubble = `Heading to ${parsed.zoneName}!`;
        this.speechBubbleUntilTick.set(agent.id, this.tickCount + 35);
      }
      return;
    }

    if (parsed.targetAgentId) {
      const target = this.agents.get(parsed.targetAgentId);
      if (!target) return;
      const dist = Math.hypot(target.x - agent.x, target.z - agent.z);
      if (dist <= 2.5) {
        await this.executeOperatorInteraction(agent, parsed);
        return;
      }
      const started = await this.startOperatorWalkToPoint(
        agent,
        { x: target.x, z: target.z },
        `${parsed.action} ${target.displayName}`
      );
      if (started) {
        this.pendingOperatorInteractions.set(agent.id, parsed);
        agent.speechBubble = `Going to ${target.displayName}...`;
        this.speechBubbleUntilTick.set(agent.id, this.tickCount + 35);
      }
      return;
    }

    await this.executeOperatorInteraction(agent, parsed);
  }

  private async startOperatorWalkToPoint(
    agent: AgentRuntimeState,
    target: { x: number; z: number },
    summary: string
  ): Promise<boolean> {
    const walkableTarget = resolveNearestWalkablePoint(this.grid, target, 2);
    if (!walkableTarget) return false;
    const path = findPathAStar(this.grid, { x: agent.x, z: agent.z }, walkableTarget);
    if (path.status === 'NO_PATH' || path.status === 'INVALID_START' || path.status === 'INVALID_TARGET') {
      return false;
    }
    if (
      agent.activeTask &&
      (agent.activeTask.state === 'MOVING' ||
        agent.activeTask.state === 'PLANNING' ||
        agent.activeTask.state === 'INTERACTING')
    ) {
      agent.activeTask.state = 'CANCELLED';
      agent.activeTask.finishedSimTime = this.clock.simTime;
      agent.activeTask.resultSummary = 'Superseded by operator command';
      releaseEntityReservationsForAgent(this.entities, agent.id);
      this.interactingTicksRemaining.delete(agent.id);
      await this.persistence.upsertTask(agent.activeTask);
    }
    this.bumpTaskGeneration(agent.id);
    const task: AgentTaskSummary = {
      id: crypto.randomUUID(),
      runId: this.runId,
      agentId: agent.id,
      action: 'MOVE_TO',
      targetType: 'POINT',
      targetPoint: walkableTarget,
      state: 'MOVING',
      navVersion: this.navVersion,
      waypoints: path.waypoints,
      waypointIndex: 0,
      createdSimTime: this.clock.simTime,
      startedSimTime: this.clock.simTime,
      resultSummary: summary,
    };
    agent.activeTask = task;
    await this.persistence.upsertTask(task);
    return true;
  }

  private async executeOperatorInteraction(
    agent: AgentRuntimeState,
    parsed: Extract<ParsedOperatorCommand, { kind: 'INTERACT_AGENT' }>
  ): Promise<void> {
    const target = parsed.targetAgentId ? this.agents.get(parsed.targetAgentId) : undefined;
    let bubbleText = '';
    if (parsed.action === 'HUG') {
      bubbleText = target ? `*hugs ${target.displayName}*` : '*hugs warmly*';
      agent.needs = applyNeedDelta(agent.needs, { social: 22, comfort: 12 });
      if (target) {
        target.needs = applyNeedDelta(target.needs, { social: 22, comfort: 12 });
      }
    } else if (parsed.action === 'SCOLD') {
      bubbleText = target
        ? `Hey ${target.displayName}, ${parsed.topic}!`
        : `Hey! ${parsed.topic}!`;
      if (target) {
        target.needs = applyNeedDelta(target.needs, { comfort: -8 });
      }
    } else {
      bubbleText = target ? `Hey ${target.displayName}!` : 'Hello everyone!';
      agent.needs = applyNeedDelta(agent.needs, { social: 14 });
      if (target) {
        target.needs = applyNeedDelta(target.needs, { social: 14 });
      }
    }

    agent.speechBubble = bubbleText.slice(0, 64);
    this.speechBubbleUntilTick.set(agent.id, this.tickCount + 40);

    const msg: AgentMessageRecord = {
      id: crypto.randomUUID(),
      runId: this.runId,
      senderId: agent.id,
      senderName: agent.displayName,
      recipientId: target?.id ?? 'everyone',
      text: bubbleText.slice(0, 160),
      simTime: this.clock.simTime,
      createdAt: new Date().toISOString(),
    };
    await this.persistence.saveMessage(msg);
    this.broadcast({
      type: 'agent.message',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: msg,
    });
    await this.emitEvent('OPERATOR', agent.id, 'OPERATOR_COMMAND_EXECUTED', {
      agentId: agent.id,
      action: parsed.action,
      targetAgentId: target?.id ?? null,
      text: bubbleText,
    });
  }

  private updateAllNeeds(simDtSeconds: number): void {
    const allAgents = Array.from(this.agents.values());
    for (const agent of allAgents) {
      const profile = this.profiles.find((p) => p.id === agent.id);
      if (!profile) continue;
      const zone = this.config.zones.find((z) => z.id === agent.zoneId);
      const nearbyCount = allAgents.filter(
        (other) =>
          other.id !== agent.id &&
          Math.hypot(other.x - agent.x, other.z - agent.z) <=
            profile.perception.hearingRadiusMeters
      ).length;
      updateAgentNeeds(agent, profile, zone, this.weather, simDtSeconds, nearbyCount, this.floodedZoneIds);
      if (agent.zoneId) {
        let map = this.zoneDwellSeconds.get(agent.id);
        if (!map) {
          map = new Map();
          this.zoneDwellSeconds.set(agent.id, map);
        }
        map.set(agent.zoneId, Number(((map.get(agent.zoneId) ?? 0) + simDtSeconds).toFixed(2)));
      }
    }
  }

  private async scheduleEligibleDecisions(): Promise<void> {
    const allAgents = Array.from(this.agents.values());
    const nowMs = Date.now();

    for (const agent of allAgents) {
      if (agent.activeTask !== null) continue;
      const profile = this.profiles.find((p) => p.id === agent.id);
      if (!profile) continue;
      if (!this.scheduler.canSchedule(agent.id, profile, nowMs)) continue;

      const directMessages = await this.persistence.listMessages(this.runId, agent.id, 5);
      const seenMsgIds = new Set(directMessages.map((m) => m.id));
      const overheard = this.recentRoomMessages
        .filter(
          (entry) =>
            !seenMsgIds.has(entry.msg.id) &&
            entry.msg.senderId !== agent.id &&
            this.clock.simTime - entry.msg.simTime <= 240 &&
            Math.hypot(entry.x - agent.x, entry.z - agent.z) <=
              profile.perception.hearingRadiusMeters
        )
        .slice(-3)
        .map((entry) => entry.msg);
      const recentMessages = [...directMessages, ...overheard]
        .filter((m) => {
          if (m.senderId === 'system') {
            const lower = m.text.toLowerCase();
            if (this.floodedZoneIds.size === 0 && lower.includes('flood')) return false;
            if (this.weather === 'clear' && lower.includes('storm')) return false;
          }
          return true;
        })
        .sort((a, b) => b.simTime - a.simTime)
        .slice(0, 5);

      const myInitiative = computeInitiativeScore(profile);
      const zoneId = agent.zoneId;
      const activeSpeakerInZone =
        zoneId !== null &&
        allAgents.some(
          (other) =>
            other.id !== agent.id &&
            other.zoneId === zoneId &&
            other.activeTask?.action === 'COMMUNICATE'
        );
      const recentZoneSpeech =
        zoneId !== null && nowMs - (this.zoneLastSpokenWallMs.get(zoneId) ?? 0) < 3000;
      const higherInitiativeReadyInZone =
        zoneId !== null &&
        allAgents.some((other) => {
          if (other.id === agent.id || other.zoneId !== zoneId || other.activeTask !== null) {
            return false;
          }
          const otherProfile = this.profiles.find((p) => p.id === other.id);
          if (!otherProfile) return false;
          return (
            computeInitiativeScore(otherProfile) > myInitiative &&
            this.scheduler.canSchedule(other.id, otherProfile, nowMs)
          );
        });
      const yieldFloor =
        activeSpeakerInZone || recentZoneSpeech || higherInitiativeReadyInZone;

      const lastSent = this.lastSentByAgent.get(agent.id) ?? null;
      const baseObservation = buildAgentObservation({
        agent,
        profile,
        allAgents,
        entities: this.entities,
        recentMessages,
        weather: this.weather,
        floodedZoneIds: Array.from(this.floodedZoneIds),
        simTime: this.clock.simTime,
        lastSentText: lastSent && this.clock.simTime - lastSent.simTime <= 180 ? lastSent.text : null,
      });

      // Record novel/landmark entity discoveries scoped strictly to this perceiving agent
      let discovered = this.agentDiscoveries.get(agent.id);
      if (!discovered) {
        discovered = new Set();
        this.agentDiscoveries.set(agent.id, discovered);
      }
      for (const ent of baseObservation.nearbyEntities) {
        if (!discovered.has(ent.id)) {
          discovered.add(ent.id);
          if (ent.tags.includes('novel') || ent.tags.includes('landmark')) {
            await this.recordScopedMemoryAndConsolidate({
              id: crypto.randomUUID(),
              runId: this.runId,
              ownerAgentId: agent.id,
              kind: 'EPISODIC',
              sourceType: 'OBSERVATION',
              sourceEventId: `discovery:${agent.id}:${ent.id}`,
              sourceAgentId: null,
              entityIds: [ent.id],
              tags: [ent.type, 'discovery', ...ent.tags.slice(0, 4)],
              summary: `Discovered ${ent.name} in ${ent.zoneId}.`,
              facts: { entityType: ent.type, zoneId: ent.zoneId },
              importance: 0.72,
              confidence: 1.0,
              simTime: this.clock.simTime,
              createdAt: new Date().toISOString(),
              archived: false,
            });
          }
        }
      }

      let relevantMemories = baseObservation.relevantMemories ?? [];
      let relevantBeliefs = baseObservation.relevantBeliefs ?? [];
      if (!this.memoryAblation) {
        const [scopedMemories, scopedBeliefs] = await Promise.all([
          this.persistence.listMemories(this.runId, agent.id, { includeArchived: false, limit: 150 }),
          this.persistence.listBeliefs(this.runId, agent.id),
        ]);
        relevantMemories = retrieveScopedMemories(scopedMemories, {
          runId: this.runId,
          ownerAgentId: agent.id,
          simTime: this.clock.simTime,
          weather: this.weather,
          floodedZoneIds: Array.from(this.floodedZoneIds),
          nearbyEntities: baseObservation.nearbyEntities,
          limit: 8,
        });
        if (relevantMemories.length > 0) {
          this.retrievalCountThisRun++;
        }
        relevantBeliefs = scopedBeliefs
          .filter((b) => b.status !== 'ARCHIVED')
          .map((b) => ({
            id: b.id,
            associationKey: b.associationKey,
            subjectTag: b.subjectTag,
            suggestedAction: b.suggestedAction,
            confidence: b.confidence,
            status: b.status,
            supportingMemoryIds: b.supportingMemoryIds,
            contradictingMemoryIds: b.contradictingMemoryIds,
          }));
      }

      const observation = {
        ...baseObservation,
        relevantMemories,
        relevantBeliefs,
      };
      const candidateActions = generateCandidateActions({
        agent,
        profile,
        observation,
        allAgents,
        allEntities: this.entities,
        zones: this.config.zones,
        recentActionKeys: this.recentActionKeys.get(agent.id) ?? [],
        lastSentMessage: this.lastSentByAgent.get(agent.id) ?? null,
        yieldFloor,
      });

      const decisionId = crypto.randomUUID();
      const taskGeneration = this.taskGenerations.get(agent.id) ?? 1;

      void this.scheduler.dispatchDecision(
        {
          runId: this.runId,
          decisionId,
          agentId: agent.id,
          snapshotRevision: this.worldRevision,
          taskGeneration,
          simTime: this.clock.simTime,
          profile: structuredClone(profile),
          needs: { ...agent.needs },
          observation,
          candidateActions,
        },
        (result) => {
          this.commandQueue.enqueue({
            id: crypto.randomUUID(),
            type: 'DECISION_RESULT',
            result,
            trigger: 'idle_schedule',
          });
        }
      );
    }
  }

  private async advanceAgents(dtSeconds: number): Promise<boolean> {
    let anyMoved = false;
    const samplesToSave: TrajectorySampleRecord[] = [];

    for (const agent of this.agents.values()) {
      const task = agent.activeTask;
      if (!task) continue;

      if (task.state === 'INTERACTING') {
        const rem = (this.interactingTicksRemaining.get(agent.id) ?? 1) - 1;
        if (rem > 0) {
          this.interactingTicksRemaining.set(agent.id, rem);
          continue;
        }
        this.interactingTicksRemaining.delete(agent.id);
        const dialogue = this.pendingDialogue.get(agent.id) ?? null;
        this.pendingDialogue.delete(agent.id);

        const exec = commitTaskEffect({
          agent,
          task,
          entities: this.entities,
          allAgents: this.agents,
          grid: this.grid,
          simTime: this.clock.simTime,
          dialogue,
        });

        task.state = exec.ok ? 'COMPLETED' : 'FAILED';
        task.failureCode = exec.failureCode;
        task.resultSummary = exec.summary;
        task.finishedSimTime = this.clock.simTime;
        agent.activeTask = null;
        await this.persistence.upsertTask(task);

        if (exec.ok && task.action === 'MOVE_TO') {
          const pendingOp = this.pendingOperatorInteractions.get(agent.id);
          if (pendingOp) {
            this.pendingOperatorInteractions.delete(agent.id);
            await this.executeOperatorInteraction(agent, pendingOp);
          }
        }

        if (exec.ok) {
          if (exec.eventType && exec.eventPayload) {
            this.entitiesDirty = true;
            await this.emitEvent('AGENT', agent.id, exec.eventType, exec.eventPayload);
            if (exec.eventType === 'OBJECT_CLEANED' && typeof exec.eventPayload.entityId === 'string') {
              const cleanedId = exec.eventPayload.entityId;
              for (const other of this.agents.values()) {
                if (
                  other.id !== agent.id &&
                  other.activeTask?.action === 'CLEAN_UP' &&
                  other.activeTask?.targetId === cleanedId
                ) {
                  other.activeTask.state = 'CANCELLED';
                  other.activeTask.finishedSimTime = this.clock.simTime;
                  other.activeTask.resultSummary = 'Already cleaned by another resident';
                  await this.persistence.upsertTask(other.activeTask);
                  other.activeTask = null;
                  this.interactingTicksRemaining.delete(other.id);
                  this.bumpTaskGeneration(other.id);
                }
              }
            }
          }
          if (exec.spokenMessage) {
            const msg: AgentMessageRecord = {
              id: crypto.randomUUID(),
              runId: this.runId,
              senderId: agent.id,
              senderName: agent.displayName,
              recipientId: exec.spokenMessage.recipientId,
              text: exec.spokenMessage.text,
              simTime: this.clock.simTime,
              createdAt: new Date().toISOString(),
            };
            await this.persistence.saveMessage(msg);
            this.recentRoomMessages.push({
              msg,
              zoneId: agent.zoneId,
              x: agent.x,
              z: agent.z,
            });
            if (this.recentRoomMessages.length > 20) {
              this.recentRoomMessages.shift();
            }
            if (agent.zoneId) {
              this.zoneLastSpokenWallMs.set(agent.zoneId, Date.now());
            }
            this.lastSentByAgent.set(agent.id, {
              recipientId: exec.spokenMessage.recipientId,
              text: exec.spokenMessage.text,
              simTime: this.clock.simTime,
            });
            agent.speechBubble = exec.spokenMessage.text;
            this.speechBubbleUntilTick.set(agent.id, this.tickCount + 55);

            // If recipient is only idling/wandering, let them pause and listen before replying
            const recipient = this.agents.get(exec.spokenMessage.recipientId);
            if (
              recipient &&
              recipient.activeTask &&
              (recipient.activeTask.action === 'WAIT' || recipient.activeTask.action === 'MOVE_TO')
            ) {
              recipient.activeTask.state = 'CANCELLED';
              recipient.activeTask.finishedSimTime = this.clock.simTime;
              recipient.activeTask.resultSummary = 'Paused to listen to resident';
              await this.persistence.upsertTask(recipient.activeTask);
              recipient.activeTask = null;
              this.interactingTicksRemaining.delete(recipient.id);
              this.bumpTaskGeneration(recipient.id);
            }
            this.scheduler.scheduleNextIdleDelay(exec.spokenMessage.recipientId, 2400);
            const msgEv = await this.emitEvent('AGENT', agent.id, 'MESSAGE_DELIVERED', {
              senderId: agent.id,
              recipientId: exec.spokenMessage.recipientId,
              text: exec.spokenMessage.text,
            });
            this.broadcast({
              type: 'agent.message',
              runId: this.runId,
              sequence: ++this.realtimeSeq,
              payload: msg,
            });
            if (recipient) {
              const [senderBeliefs, senderMemories] = await Promise.all([
                this.persistence.listBeliefs(this.runId, agent.id),
                this.persistence.listMemories(this.runId, agent.id, { includeArchived: false, limit: 80 }),
              ]);
              const socialMem = createSocialSharedMemory({
                runId: this.runId,
                recipientAgentId: recipient.id,
                senderAgentId: agent.id,
                senderName: agent.displayName,
                sourceMessageId: msg.id,
                text: exec.spokenMessage.text,
                senderBeliefs,
                senderMemories,
                simTime: this.clock.simTime,
              });
              if (socialMem) {
                await this.recordScopedMemoryAndConsolidate(socialMem, msgEv.id);
              }
            }
          }
          const completedEv = await this.emitEvent('AGENT', agent.id, 'TASK_COMPLETED', {
            agentId: agent.id,
            taskId: task.id,
            action: task.action,
            targetId: task.targetId,
            summary: exec.summary,
          });
          if (task.targetId) {
            const targetEnt = this.entities.find((e) => e.id === task.targetId);
            if (targetEnt) {
              const actionMem = createActionMemory({
                runId: this.runId,
                ownerAgentId: agent.id,
                sourceEventId: completedEv.id,
                action: task.action,
                entity: targetEnt,
                weather: this.weather,
                simTime: this.clock.simTime,
              });
              if (actionMem) {
                await this.recordScopedMemoryAndConsolidate(actionMem, completedEv.id);
              }
            }
          }
        } else {
          await this.emitEvent('AGENT', agent.id, 'TASK_FAILED', {
            agentId: agent.id,
            taskId: task.id,
            action: task.action,
            reason: exec.failureCode,
          });
        }
        anyMoved = true;
        continue;
      }

      if (task.state !== 'MOVING') continue;

      // Track moving target for COMMUNICATE so speakers actually meet up
      if (task.action === 'COMMUNICATE' && task.targetId) {
        const targetAgent = this.agents.get(task.targetId);
        if (targetAgent) {
          const distToTarget = Math.hypot(targetAgent.x - agent.x, targetAgent.z - agent.z);
          if (distToTarget <= 2.0) {
            task.state = 'INTERACTING';
            this.interactingTicksRemaining.set(agent.id, 6);
            await this.persistence.upsertTask(task);
            continue;
          }
          if (
            this.tickCount % 10 === 0 &&
            task.targetPoint &&
            Math.hypot(targetAgent.x - task.targetPoint.x, targetAgent.z - task.targetPoint.z) > 1.5
          ) {
            const nearPt = resolveNearestWalkablePoint(
              this.grid,
              { x: targetAgent.x, z: targetAgent.z },
              2
            );
            if (nearPt) {
              const replan = findPathAStar(this.grid, { x: agent.x, z: agent.z }, nearPt);
              if (replan.status === 'FOUND') {
                task.targetPoint = nearPt;
                task.waypoints = replan.waypoints;
                task.waypointIndex = replan.waypoints.length > 1 ? 1 : 0;
                task.navVersion = replan.navVersion;
              }
            }
          }
        }
      }

      const profile = this.profiles.find((p) => p.id === agent.id);
      const speed = profile?.movement.speedMetersPerSecond ?? 1.1;
      let remainingStep = speed * dtSeconds;

      while (remainingStep > 0 && task.waypointIndex < task.waypoints.length) {
        const target = task.waypoints[task.waypointIndex];
        const dx = target.x - agent.x;
        const dz = target.z - agent.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= 1e-4) {
          task.waypointIndex++;
          continue;
        }

        agent.facing = Math.atan2(dx, dz);

        if (dist <= remainingStep) {
          agent.x = target.x;
          agent.z = target.z;
          remainingStep -= dist;
          task.waypointIndex++;
        } else {
          agent.x += (dx / dist) * remainingStep;
          agent.z += (dz / dist) * remainingStep;
          remainingStep = 0;
        }
        anyMoved = true;
      }

      const newZone = this.grid.findZoneAt(this.config.zones, agent.x, agent.z);
      const zoneChanged = newZone !== agent.zoneId;
      agent.zoneId = newZone;

      if (task.waypointIndex >= task.waypoints.length) {
        if (task.action === 'MOVE_TO') {
          task.state = 'COMPLETED';
          task.finishedSimTime = this.clock.simTime;
          task.resultSummary = 'Arrived at destination';
          agent.activeTask = null;
          await this.persistence.upsertTask(task);
          samplesToSave.push({
            runId: this.runId,
            agentId: agent.id,
            taskId: task.id,
            simTime: this.clock.simTime,
            x: agent.x,
            z: agent.z,
            zoneId: agent.zoneId,
            sampleType: 'END',
          });
          await this.emitEvent('AGENT', agent.id, 'TASK_COMPLETED', {
            agentId: agent.id,
            taskId: task.id,
            action: task.action,
            zoneId: agent.zoneId,
          });
        } else {
          task.state = 'INTERACTING';
          this.interactingTicksRemaining.set(agent.id, this.getInteractionTicks(task));
          await this.persistence.upsertTask(task);
          samplesToSave.push({
            runId: this.runId,
            agentId: agent.id,
            taskId: task.id,
            simTime: this.clock.simTime,
            x: agent.x,
            z: agent.z,
            zoneId: agent.zoneId,
            sampleType: 'END',
          });
        }
      } else {
        const lastTick = this.lastTrajectoryTick.get(agent.id) ?? -999;
        if (zoneChanged || this.tickCount - lastTick >= 5) {
          this.lastTrajectoryTick.set(agent.id, this.tickCount);
          samplesToSave.push({
            runId: this.runId,
            agentId: agent.id,
            taskId: task.id,
            simTime: this.clock.simTime,
            x: agent.x,
            z: agent.z,
            zoneId: agent.zoneId,
            sampleType: zoneChanged ? 'ZONE_CHANGE' : 'MOVE',
          });
        }
      }
    }

    if (samplesToSave.length > 0) {
      await this.persistence.saveTrajectorySamples(samplesToSave);
    }

    if (this.enforcePersonalSpace()) {
      anyMoved = true;
    }

    return anyMoved;
  }

  private findFreeSpotNear(
    target: { x: number; z: number },
    excludeAgentId: string
  ): { x: number; z: number } {
    const isSpotFree = (pt: { x: number; z: number }) => {
      for (const other of this.agents.values()) {
        if (other.id === excludeAgentId) continue;
        if (Math.hypot(other.x - pt.x, other.z - pt.z) < 0.55) return false;
        const tp = other.activeTask?.targetPoint;
        if (tp && Math.hypot(tp.x - pt.x, tp.z - pt.z) < 0.55) return false;
      }
      return true;
    };

    const base = this.grid.worldToCell(target.x, target.z);
    if (this.grid.isWalkable(base.col, base.row)) {
      const pt = this.grid.cellToWorld(base.col, base.row);
      if (isSpotFree(pt)) return pt;
    }

    for (let radius = 1; radius <= 3; radius++) {
      for (let dr = -radius; dr <= radius; dr++) {
        for (let dc = -radius; dc <= radius; dc++) {
          if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
          const c = base.col + dc;
          const r = base.row + dr;
          if (!this.grid.isWalkable(c, r)) continue;
          const pt = this.grid.cellToWorld(c, r);
          if (isSpotFree(pt)) return pt;
        }
      }
    }
    return target;
  }

  private enforcePersonalSpace(): boolean {
    let nudged = false;
    const list = Array.from(this.agents.values());
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.activeTask?.state === 'MOVING') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.activeTask?.state === 'MOVING') continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 0.52) {
          const spot = this.findFreeSpotNear({ x: b.x, z: b.z }, b.id);
          if (Math.hypot(spot.x - b.x, spot.z - b.z) >= 0.4) {
            b.x = spot.x;
            b.z = spot.z;
            b.zoneId = this.grid.findZoneAt(this.config.zones, b.x, b.z);
            nudged = true;
          }
        }
      }
    }
    return nudged;
  }

  private async emitEvent(
    sourceType: WorldEvent['source']['type'],
    sourceId: string | undefined,
    type: string,
    payload: Record<string, unknown>,
    correlationId?: string,
    causationId?: string
  ): Promise<WorldEvent> {
    const event: WorldEvent = {
      id: crypto.randomUUID(),
      runId: this.runId,
      seq: ++this.eventSeq,
      type,
      simTime: this.clock.simTime,
      wallTime: new Date().toISOString(),
      source: { type: sourceType, id: sourceId },
      correlationId,
      causationId,
      worldRevision: this.worldRevision,
      schemaVersion: 1,
      payload,
    };
    await this.persistence.saveEvent(event);
    this.broadcast({
      type: 'world.event',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: event,
    });
    return event;
  }

  private broadcastRunChanged(): void {
    this.broadcast({
      type: 'run.changed',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: {
        status: this.status,
        speedMultiplier: this.clock.speedMultiplier,
        simTime: this.clock.simTime,
      },
    });
  }

  private broadcastCommandResult(
    commandId: string,
    status: 'COMPLETED' | 'FAILED' | 'REJECTED',
    error?: string
  ): void {
    this.broadcast({
      type: 'command.result',
      runId: this.runId,
      sequence: ++this.realtimeSeq,
      payload: { commandId, status, error },
    });
  }

  private async triggerDisasterAlert(alertText: string, comfortDrop: number): Promise<void> {
    for (const ag of this.agents.values()) {
      ag.needs = {
        ...ag.needs,
        comfort: Math.max(10, Number((ag.needs.comfort - comfortDrop).toFixed(2))),
      };
      if (ag.activeTask && ag.activeTask.action !== 'CLOSE') {
        ag.activeTask.state = 'CANCELLED';
        ag.activeTask.finishedSimTime = this.clock.simTime;
        ag.activeTask.resultSummary = 'Interrupted by emergency alert';
        await this.persistence.upsertTask(ag.activeTask);
        ag.activeTask = null;
        this.interactingTicksRemaining.delete(ag.id);
        this.bumpTaskGeneration(ag.id);
      }
      await this.persistence.saveMessage({
        id: crypto.randomUUID(),
        runId: this.runId,
        senderId: 'system',
        senderName: 'House Alert',
        recipientId: ag.id,
        text: alertText,
        simTime: this.clock.simTime,
        createdAt: new Date().toISOString(),
      });
      this.scheduler.triggerNow(ag.id);
    }
  }

  private getInteractionTicks(task: AgentTaskSummary): number {
    if (task.action === 'REST') return 35;
    if (task.action === 'WAIT') return 15;
    if (task.action === 'COMMUNICATE') return 14;
    const ent = task.targetId ? this.entities.find((e) => e.id === task.targetId) : undefined;
    if (ent?.type === 'tv') return 40;
    if (ent?.type === 'easel' || ent?.type === 'stove') return 30;
    if (ent?.type === 'cctv_desk') return 18;
    return 12;
  }

  private tickWorldTimers(): void {
    const tv = this.entities.find((e) => e.id === 'tv_living');
    if (tv && tv.state.active === true) {
      const rem = typeof tv.state.remainingMinutes === 'number' ? tv.state.remainingMinutes : 20;
      if (rem <= 1) {
        const genres = ['Cozy Mystery', 'Sci-Fi', 'Anime', 'Action', 'Cooking Show'];
        const cur = typeof tv.state.genre === 'string' ? tv.state.genre : genres[0];
        const nextGenre = genres[(genres.indexOf(cur) + 1) % genres.length];
        tv.state.genre = nextGenre;
        tv.state.remainingMinutes = 25;
      } else {
        tv.state.remainingMinutes = rem - 1;
      }
      this.entitiesDirty = true;
    }
  }

  setMemoryAblation(enabled: boolean): void {
    this.memoryAblation = enabled;
  }

  async getAgentMemories(agentId: string, includeArchived = false): Promise<AgentMemory[]> {
    return this.persistence.listMemories(this.runId, agentId, {
      includeArchived,
      limit: 150,
    });
  }

  async getAgentBeliefs(agentId: string): Promise<AgentBelief[]> {
    return this.persistence.listBeliefs(this.runId, agentId);
  }

  async addOperatorMemory(
    agentId: string,
    req: CreateMemoryRequest
  ): Promise<AgentMemory | null> {
    if (!this.agents.has(agentId)) return null;
    const mem: AgentMemory = {
      id: crypto.randomUUID(),
      runId: this.runId,
      ownerAgentId: agentId,
      kind: req.kind,
      sourceType: req.sourceType,
      sourceEventId: `op_${crypto.randomUUID()}`,
      sourceAgentId: 'operator',
      entityIds: req.entityIds,
      tags: req.tags,
      summary: req.summary,
      facts: req.facts,
      importance: req.importance,
      confidence: req.confidence,
      simTime: this.clock.simTime,
      createdAt: new Date().toISOString(),
      archived: false,
    };
    await this.recordScopedMemoryAndConsolidate(mem);
    return mem;
  }

  async setMemoryArchived(
    agentId: string,
    memoryId: string,
    archived: boolean
  ): Promise<AgentMemory | null> {
    const updated = await this.persistence.setMemoryArchived(
      this.runId,
      agentId,
      memoryId,
      archived
    );
    if (!updated) return null;
    await this.reconsolidateAgentBeliefs(agentId);
    return updated;
  }

  private async reconsolidateAgentBeliefs(
    agentId: string,
    causationId?: string
  ): Promise<void> {
    const [memories, existingBeliefs] = await Promise.all([
      this.persistence.listMemories(this.runId, agentId, { includeArchived: false, limit: 200 }),
      this.persistence.listBeliefs(this.runId, agentId),
    ]);
    const nextBeliefs = consolidateAgentBeliefs({
      runId: this.runId,
      ownerAgentId: agentId,
      memories,
      existingBeliefs,
      simTime: this.clock.simTime,
    });
    for (const belief of nextBeliefs) {
      await this.persistence.upsertBelief(belief);
      await this.emitEvent(
        'AGENT',
        agentId,
        'BELIEF_UPDATED',
        {
          beliefId: belief.id,
          associationKey: belief.associationKey,
          status: belief.status,
          confidence: belief.confidence,
          suggestedAction: belief.suggestedAction,
          supportingCount: belief.supportingMemoryIds.length,
          contradictingCount: belief.contradictingMemoryIds.length,
        },
        undefined,
        causationId
      );
    }
  }

  private async recordScopedMemoryAndConsolidate(
    memory: AgentMemory,
    causationId?: string
  ): Promise<boolean> {
    const saved = await this.persistence.saveMemory(memory);
    if (!saved) return false;
    const ev = await this.emitEvent(
      memory.sourceType === 'OPERATOR'
        ? 'OPERATOR'
        : memory.sourceType === 'FIXTURE'
          ? 'FIXTURE'
          : 'AGENT',
      memory.ownerAgentId,
      'MEMORY_CREATED',
      {
        memoryId: memory.id,
        ownerAgentId: memory.ownerAgentId,
        kind: memory.kind,
        sourceType: memory.sourceType,
        entityIds: memory.entityIds,
        tags: memory.tags,
        summary: memory.summary,
      },
      undefined,
      causationId
    );
    await this.reconsolidateAgentBeliefs(memory.ownerAgentId, ev.id);
    return true;
  }

  async getRunMetrics(runId = this.runId): Promise<RunMetrics> {
    const [events, data] = await Promise.all([
      this.persistence.listEvents(runId, 2000),
      this.persistence.listRunExportData(runId),
    ]);
    const acceptedOrFallback = data.decisions.filter((d) => d.status !== 'REJECTED').length;
    const rejected = data.decisions.filter((d) => d.status === 'REJECTED').length;
    const completedTasks = data.tasks.filter((t) => t.state === 'COMPLETED');
    const failedTasks = data.tasks.filter((t) => t.state === 'FAILED');
    const navTasks = data.tasks.filter(
      (t) => t.action !== 'WAIT' && (t.state === 'COMPLETED' || t.state === 'FAILED')
    );
    const navSucceeded = navTasks.filter((t) => t.state === 'COMPLETED').length;

    let distanceTraveledMeters = 0;
    const trajByAgent = new Map<string, TrajectorySampleRecord[]>();
    for (const s of data.trajectories) {
      if (s.sampleType === 'RELOCATE') continue;
      let arr = trajByAgent.get(s.agentId);
      if (!arr) {
        arr = [];
        trajByAgent.set(s.agentId, arr);
      }
      arr.push(s);
    }
    for (const arr of trajByAgent.values()) {
      for (let i = 1; i < arr.length; i++) {
        distanceTraveledMeters += Math.hypot(arr[i].x - arr[i - 1].x, arr[i].z - arr[i - 1].z);
      }
    }

    const latencies = data.decisions.map((d) => d.latencyMs).sort((a, b) => a - b);
    const percentile = (p: number): number | null => {
      if (latencies.length === 0) return null;
      const idx = Math.min(latencies.length - 1, Math.floor((latencies.length - 1) * p));
      return latencies[idx];
    };

    const inputTokens = data.llmUsage.reduce((acc, u) => acc + Number(u.inputTokens ?? 0), 0);
    const outputTokens = data.llmUsage.reduce((acc, u) => acc + Number(u.outputTokens ?? 0), 0);
    const actualMicroUsd = data.llmUsage.reduce((acc, u) => acc + Number(u.actualMicroUsd ?? 0), 0);
    const fallbacks = data.decisions.filter((d) => d.status === 'FALLBACK').length;

    const dwellObj: Record<string, Record<string, number>> = {};
    if (runId === this.runId) {
      for (const [agId, zMap] of this.zoneDwellSeconds.entries()) {
        dwellObj[agId] = Object.fromEntries(zMap.entries());
      }
    }

    let discoveries = 0;
    for (const set of this.agentDiscoveries.values()) discoveries += set.size;

    return {
      runId,
      simTime: runId === this.runId ? this.clock.simTime : 0,
      status: runId === this.runId ? this.status : 'COMPLETED',
      decisionsProposed: data.decisions.length,
      tasksCompleted: completedTasks.length,
      tasksFailed: failedTasks.length,
      rejectionRate:
        data.decisions.length > 0 ? Number((rejected / data.decisions.length).toFixed(3)) : null,
      navigationAttempts: navTasks.length,
      navigationSuccessRate:
        navTasks.length > 0 ? Number((navSucceeded / navTasks.length).toFixed(3)) : null,
      replans: events.filter((e) => e.type === 'PATH_REPLANNED').length,
      distanceTraveledMeters: Number(distanceTraveledMeters.toFixed(2)),
      safetyRelocations: events.filter((e) => e.type === 'SAFETY_RELOCATION').length,
      discoveries: Math.max(
        discoveries,
        data.memories.filter((m) => m.tags.includes('discovery')).length
      ),
      cleanupsCompleted: completedTasks.filter((t) => t.action === 'CLEAN_UP').length,
      preventiveActionsCompleted: completedTasks.filter((t) => t.action === 'CLOSE').length,
      windowDamageIncidents: events.filter((e) => e.type === 'OBJECT_DAMAGED').length,
      ruleEffectsSkipped: events.filter((e) => e.type === 'RULE_EFFECT_SKIPPED').length,
      relevantMemoryRetrievals: Math.max(
        runId === this.runId ? this.retrievalCountThisRun : 0,
        data.decisions.filter((d) => (d.referencedMemoryIds?.length ?? 0) > 0).length
      ),
      decisionLatencyMs: {
        count: latencies.length,
        p50: percentile(0.5),
        p95: percentile(0.95),
      },
      apiUsage: {
        calls: acceptedOrFallback > 0 ? data.llmUsage.length : data.llmUsage.length,
        inputTokens,
        outputTokens,
        actualMicroUsd,
        fallbacks,
      },
      zoneDwellSeconds: dwellObj,
    };
  }

  async getRunExportBundle(runId = this.runId): Promise<RunExportBundle> {
    const [events, data, metrics, runs] = await Promise.all([
      this.persistence.listEvents(runId, 2000),
      this.persistence.listRunExportData(runId),
      this.getRunMetrics(runId),
      this.persistence.listRuns(50),
    ]);
    const runMeta = runs.find((r) => r.id === runId);
    const trajectories: Record<string, Array<Record<string, unknown>>> = {};
    for (const t of data.trajectories) {
      if (!trajectories[t.agentId]) trajectories[t.agentId] = [];
      trajectories[t.agentId].push({
        simTime: t.simTime,
        x: t.x,
        z: t.z,
        zoneId: t.zoneId,
        sampleType: t.sampleType,
        taskId: t.taskId,
      });
    }

    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      run: {
        id: runId,
        worldId: runMeta?.worldId ?? this.config.id,
        seed: runMeta?.seed ?? this.seed,
        status: runId === this.runId ? this.status : (runMeta?.status ?? 'COMPLETED'),
        simTime: runId === this.runId ? this.clock.simTime : metrics.simTime,
        weather: runId === this.runId ? this.weather : 'clear',
        floodedZoneIds: runId === this.runId ? Array.from(this.floodedZoneIds) : [],
      },
      metrics,
      events: events.reverse().map((e) => ({ ...e })),
      decisions: data.decisions.map((d) => ({
        id: d.id,
        agentId: d.agentId,
        action: d.action,
        targetId: d.targetId,
        providerActual: d.providerActual,
        model: d.model,
        status: d.status,
        rationale: d.rationale,
        referencedMemoryIds: d.referencedMemoryIds ?? [],
        latencyMs: d.latencyMs,
        simTime: d.simTime,
      })),
      memories: data.memories,
      beliefs: data.beliefs,
      messages: data.messages.map((m) => ({ ...m })),
      trajectories,
    };
  }

  private broadcast(msg: RealtimeMessage): void {
    for (const listener of this.listeners) {
      try {
        listener(msg);
      } catch {
        // Ignore individual listener errors so simulation loop never stalls
      }
    }
  }
}

const AGENT_ANGLES: Record<string, number> = {
  angela: 0.3,
  vivianne: 0.3 + (2 * Math.PI) / 5,
  nixia: 0.3 + (4 * Math.PI) / 5,
  virelia: 0.3 + (6 * Math.PI) / 5,
  zaria: 0.3 + (8 * Math.PI) / 5,
};

function agentCircleOffset(agentId: string, radius: number): { dx: number; dz: number } {
  const angle = AGENT_ANGLES[agentId] ?? 0.3;
  return {
    dx: Math.cos(angle) * (radius + 0.35),
    dz: Math.sin(angle) * (radius + 0.35),
  };
}
