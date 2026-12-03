import type mysql from 'mysql2/promise';
import type {
  AgentBelief,
  AgentMemory,
  AgentMessageRecord,
  AgentProfile,
  AgentTaskSummary,
  AssetRecord,
  DecisionRecord,
  EventRule,
  ScheduledEffectRecord,
  WorldConfig,
  WorldEvent,
  WorldSnapshot,
} from '@garden-house/contracts';

export interface RunSummaryRecord {
  id: string;
  worldId: string;
  seed: number;
  status: string;
  startedAt: string;
  endedAt: string | null;
}

export interface TrajectorySampleRecord {
  runId: string;
  agentId: string;
  taskId: string | null;
  simTime: number;
  x: number;
  z: number;
  zoneId: string | null;
  sampleType: 'MOVE' | 'START' | 'END' | 'ZONE_CHANGE' | 'REPLAN' | 'RELOCATE';
}

export interface SimulationPersistence {
  loadWorldConfig(worldId: string): Promise<WorldConfig | null>;
  saveWorldConfig(config: WorldConfig): Promise<void>;
  loadAgentProfiles(): Promise<AgentProfile[]>;
  saveAgentProfile(profile: AgentProfile): Promise<void>;
  saveDecision(decision: DecisionRecord): Promise<void>;
  listDecisions(runId: string, agentId: string, limit?: number): Promise<DecisionRecord[]>;
  saveMessage(message: AgentMessageRecord): Promise<void>;
  listMessages(runId: string, agentId: string, limit?: number): Promise<AgentMessageRecord[]>;
  recordLlmUsage(usage: {
    id: string;
    runId: string;
    agentId: string;
    decisionId: string;
    provider: string;
    model: string;
    status: string;
    inputTokens: number;
    outputTokens: number;
    reservedMicroUsd: number;
    actualMicroUsd: number | null;
    latencyMs: number;
  }): Promise<void>;
  listAssets(): Promise<AssetRecord[]>;
  getAsset(id: string): Promise<AssetRecord | null>;
  saveAsset(asset: AssetRecord): Promise<void>;
  deleteAsset(id: string): Promise<void>;
  listRules(worldId: string): Promise<EventRule[]>;
  saveRule(worldId: string, rule: EventRule): Promise<void>;
  saveScheduledEffect(effect: ScheduledEffectRecord): Promise<void>;
  listScheduledEffects(runId: string): Promise<ScheduledEffectRecord[]>;
  createRun(params: {
    runId: string;
    worldId: string;
    seed: number;
    status: string;
    config: WorldConfig;
    profiles: AgentProfile[];
  }): Promise<void>;
  updateRunStatus(runId: string, status: string, ended?: boolean): Promise<void>;
  listRuns(limit?: number): Promise<RunSummaryRecord[]>;
  saveSnapshot(snapshot: WorldSnapshot): Promise<void>;
  saveEvent(event: WorldEvent): Promise<void>;
  listEvents(runId: string, limit?: number): Promise<WorldEvent[]>;
  upsertTask(task: AgentTaskSummary): Promise<void>;
  saveTrajectorySamples(samples: TrajectorySampleRecord[]): Promise<void>;
  listTrajectory(runId: string, agentId: string, limit?: number): Promise<TrajectorySampleRecord[]>;
  saveMemory(memory: AgentMemory): Promise<boolean>;
  listMemories(
    runId: string,
    ownerAgentId: string,
    options?: { includeArchived?: boolean; limit?: number }
  ): Promise<AgentMemory[]>;
  setMemoryArchived(
    runId: string,
    ownerAgentId: string,
    memoryId: string,
    archived: boolean
  ): Promise<AgentMemory | null>;
  upsertBelief(belief: AgentBelief): Promise<void>;
  listBeliefs(runId: string, ownerAgentId: string): Promise<AgentBelief[]>;
  listRunExportData(runId: string): Promise<{
    decisions: DecisionRecord[];
    messages: AgentMessageRecord[];
    memories: AgentMemory[];
    beliefs: AgentBelief[];
    tasks: AgentTaskSummary[];
    llmUsage: Array<Record<string, unknown>>;
    trajectories: TrajectorySampleRecord[];
  }>;
  checkIdempotency(
    runId: string,
    scope: string,
    key: string,
    payloadHash: string
  ): Promise<{ exists: boolean; conflict: boolean; result?: unknown }>;
  recordIdempotency(
    id: string,
    runId: string,
    scope: string,
    key: string,
    payloadHash: string,
    status: string,
    result?: unknown
  ): Promise<void>;
}

export class MySqlPersistence implements SimulationPersistence {
  constructor(private readonly db: mysql.Pool) {}

  async loadWorldConfig(worldId: string): Promise<WorldConfig | null> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT config_json, config_version FROM worlds WHERE id = ? LIMIT 1',
      [worldId]
    );
    if (rows.length === 0) return null;
    const raw = rows[0].config_json;
    const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as WorldConfig;
    parsed.configVersion = Number(rows[0].config_version);
    return parsed;
  }

  async saveWorldConfig(config: WorldConfig): Promise<void> {
    await this.db.query(
      `INSERT INTO worlds (id, name, config_json, config_version)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         config_json = VALUES(config_json),
         config_version = VALUES(config_version)`,
      [config.id, config.name, JSON.stringify(config), config.configVersion]
    );
  }

  async loadAgentProfiles(): Promise<AgentProfile[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT profile_json, profile_version FROM agent_profiles ORDER BY agent_id ASC'
    );
    return rows.map((row) => {
      const parsed = (typeof row.profile_json === 'string'
        ? JSON.parse(row.profile_json)
        : row.profile_json) as AgentProfile;
      parsed.profileVersion = Number(row.profile_version);
      return parsed;
    });
  }

  async saveAgentProfile(profile: AgentProfile): Promise<void> {
    await this.db.query(
      `UPDATE agent_profiles SET profile_json = ?, profile_version = ? WHERE agent_id = ?`,
      [JSON.stringify(profile), profile.profileVersion, profile.id]
    );
  }

  async saveDecision(decision: DecisionRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_decisions (
         id, run_id, agent_id, trigger_name, provider_requested, provider_actual,
         model, status, selected_candidate_id, action, target_id, rationale, dialogue,
         latency_ms, input_tokens, output_tokens, fallback_reason, rejection_reason,
         candidates_json, referenced_memory_ids_json, sim_time
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        decision.id,
        decision.runId,
        decision.agentId,
        decision.trigger,
        decision.providerRequested,
        decision.providerActual,
        decision.model,
        decision.status,
        decision.selectedCandidateId,
        decision.action,
        decision.targetId ?? null,
        decision.rationale,
        decision.dialogue,
        decision.latencyMs,
        decision.inputTokens ?? null,
        decision.outputTokens ?? null,
        decision.fallbackReason ?? null,
        decision.rejectionReason ?? null,
        JSON.stringify(decision.candidates),
        JSON.stringify(decision.referencedMemoryIds ?? []),
        decision.simTime,
      ]
    );
  }

  async listDecisions(runId: string, agentId: string, limit = 30): Promise<DecisionRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_decisions WHERE run_id = ? AND agent_id = ? ORDER BY sim_time DESC, created_at DESC LIMIT ?`,
      [runId, agentId, limit]
    );
    return rows.map((r) => this.mapDecisionRow(r));
  }

  private mapDecisionRow(r: mysql.RowDataPacket): DecisionRecord {
    const parseJson = <T>(val: unknown, fallback: T): T => {
      if (val == null) return fallback;
      return typeof val === 'string' ? (JSON.parse(val) as T) : (val as T);
    };
    return {
      id: String(r.id),
      runId: String(r.run_id),
      agentId: String(r.agent_id),
      trigger: String(r.trigger_name),
      providerRequested: String(r.provider_requested) as DecisionRecord['providerRequested'],
      providerActual: String(r.provider_actual) as DecisionRecord['providerActual'],
      model: String(r.model),
      status: String(r.status) as DecisionRecord['status'],
      selectedCandidateId: String(r.selected_candidate_id),
      action: String(r.action) as DecisionRecord['action'],
      targetId: r.target_id ? String(r.target_id) : undefined,
      rationale: String(r.rationale),
      dialogue: r.dialogue ? String(r.dialogue) : null,
      latencyMs: Number(r.latency_ms),
      inputTokens: r.input_tokens != null ? Number(r.input_tokens) : undefined,
      outputTokens: r.output_tokens != null ? Number(r.output_tokens) : undefined,
      fallbackReason: r.fallback_reason ? String(r.fallback_reason) : undefined,
      rejectionReason: r.rejection_reason ? String(r.rejection_reason) : undefined,
      referencedMemoryIds: parseJson<string[]>(r.referenced_memory_ids_json, []),
      candidates: parseJson<DecisionRecord['candidates']>(r.candidates_json, []),
      simTime: Number(r.sim_time),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async saveMessage(message: AgentMessageRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_messages (id, run_id, sender_id, sender_name, recipient_id, text, sim_time)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        message.id,
        message.runId,
        message.senderId,
        message.senderName,
        message.recipientId,
        message.text,
        message.simTime,
      ]
    );
  }

  async listMessages(runId: string, agentId: string, limit = 20): Promise<AgentMessageRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT id, run_id, sender_id, sender_name, recipient_id, text, sim_time, created_at
       FROM agent_messages
       WHERE run_id = ? AND recipient_id = ?
       ORDER BY sim_time DESC, created_at DESC
       LIMIT ?`,
      [runId, agentId, limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      senderId: String(r.sender_id),
      senderName: String(r.sender_name),
      recipientId: String(r.recipient_id),
      text: String(r.text),
      simTime: Number(r.sim_time),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async recordLlmUsage(usage: {
    id: string;
    runId: string;
    agentId: string;
    decisionId: string;
    provider: string;
    model: string;
    status: string;
    inputTokens: number;
    outputTokens: number;
    reservedMicroUsd: number;
    actualMicroUsd: number | null;
    latencyMs: number;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO llm_usage (
         id, run_id, agent_id, decision_id, provider, model, status,
         input_tokens, output_tokens, reserved_micro_usd, actual_micro_usd, latency_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        usage.id,
        usage.runId,
        usage.agentId,
        usage.decisionId,
        usage.provider,
        usage.model,
        usage.status,
        usage.inputTokens,
        usage.outputTokens,
        usage.reservedMicroUsd,
        usage.actualMicroUsd,
        usage.latencyMs,
      ]
    );
  }

  async listAssets(): Promise<AssetRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT * FROM assets ORDER BY created_at DESC'
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      storageKey: String(r.storage_key),
      format: String(r.format) as AssetRecord['format'],
      checksum: String(r.checksum),
      license: String(r.license),
      sizeBytes: Number(r.size_bytes),
      metadata:
        typeof r.metadata_json === 'string'
          ? (JSON.parse(r.metadata_json) as Record<string, unknown>)
          : (r.metadata_json as Record<string, unknown>),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async getAsset(id: string): Promise<AssetRecord | null> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT * FROM assets WHERE id = ? LIMIT 1',
      [id]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      id: String(r.id),
      name: String(r.name),
      storageKey: String(r.storage_key),
      format: String(r.format) as AssetRecord['format'],
      checksum: String(r.checksum),
      license: String(r.license),
      sizeBytes: Number(r.size_bytes),
      metadata:
        typeof r.metadata_json === 'string'
          ? (JSON.parse(r.metadata_json) as Record<string, unknown>)
          : (r.metadata_json as Record<string, unknown>),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async saveAsset(asset: AssetRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO assets (id, name, storage_key, format, checksum, metadata_json, license, size_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), metadata_json = VALUES(metadata_json)`,
      [
        asset.id,
        asset.name,
        asset.storageKey,
        asset.format,
        asset.checksum,
        JSON.stringify(asset.metadata),
        asset.license,
        asset.sizeBytes,
      ]
    );
  }

  async deleteAsset(id: string): Promise<void> {
    await this.db.query('DELETE FROM assets WHERE id = ?', [id]);
  }

  async listRules(worldId: string): Promise<EventRule[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT definition_json, version, enabled FROM event_rules WHERE world_id = ? ORDER BY id ASC',
      [worldId]
    );
    return rows.map((r) => {
      const def = (typeof r.definition_json === 'string'
        ? JSON.parse(r.definition_json)
        : r.definition_json) as EventRule;
      def.version = Number(r.version);
      def.enabled = Boolean(r.enabled);
      return def;
    });
  }

  async saveRule(worldId: string, rule: EventRule): Promise<void> {
    await this.db.query(
      `INSERT INTO event_rules (id, world_id, version, enabled, definition_json)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE version = VALUES(version), enabled = VALUES(enabled), definition_json = VALUES(definition_json)`,
      [rule.id, worldId, rule.version, rule.enabled ? 1 : 0, JSON.stringify(rule)]
    );
  }

  async saveScheduledEffect(effect: ScheduledEffectRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO scheduled_effects (id, run_id, rule_id, target_id, due_sim_time, status, dedup_key, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), payload_json = VALUES(payload_json)`,
      [
        effect.id,
        effect.runId,
        effect.ruleId,
        effect.targetId,
        effect.dueSimTime,
        effect.status,
        effect.dedupKey,
        JSON.stringify(effect.payload),
      ]
    );
  }

  async listScheduledEffects(runId: string): Promise<ScheduledEffectRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      'SELECT * FROM scheduled_effects WHERE run_id = ? ORDER BY due_sim_time ASC',
      [runId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      ruleId: String(r.rule_id),
      targetId: String(r.target_id),
      dueSimTime: Number(r.due_sim_time),
      status: String(r.status) as ScheduledEffectRecord['status'],
      dedupKey: String(r.dedup_key),
      payload:
        typeof r.payload_json === 'string'
          ? (JSON.parse(r.payload_json) as Record<string, unknown>)
          : (r.payload_json as Record<string, unknown>),
    }));
  }

  async createRun(params: {
    runId: string;
    worldId: string;
    seed: number;
    status: string;
    config: WorldConfig;
    profiles: AgentProfile[];
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO simulation_runs (id, world_id, seed, status, config_snapshot_json, profile_snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        params.runId,
        params.worldId,
        params.seed,
        params.status,
        JSON.stringify(params.config),
        JSON.stringify(params.profiles),
      ]
    );
  }

  async updateRunStatus(runId: string, status: string, ended = false): Promise<void> {
    if (ended) {
      await this.db.query(
        'UPDATE simulation_runs SET status = ?, ended_at = CURRENT_TIMESTAMP(3) WHERE id = ?',
        [status, runId]
      );
    } else {
      await this.db.query('UPDATE simulation_runs SET status = ? WHERE id = ?', [
        status,
        runId,
      ]);
    }
  }

  async listRuns(limit = 20): Promise<RunSummaryRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT id, world_id, seed, status, started_at, ended_at
       FROM simulation_runs
       ORDER BY started_at DESC
       LIMIT ?`,
      [limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      worldId: String(r.world_id),
      seed: Number(r.seed),
      status: String(r.status),
      startedAt: new Date(r.started_at).toISOString(),
      endedAt: r.ended_at ? new Date(r.ended_at).toISOString() : null,
    }));
  }

  async saveSnapshot(snapshot: WorldSnapshot): Promise<void> {
    const id = crypto.randomUUID();
    await this.db.query(
      `INSERT INTO world_snapshots (id, run_id, revision, sim_time, state_json)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE state_json = VALUES(state_json), sim_time = VALUES(sim_time)`,
      [id, snapshot.runId, snapshot.worldRevision, snapshot.simTime, JSON.stringify(snapshot)]
    );
  }

  async saveEvent(event: WorldEvent): Promise<void> {
    await this.db.query(
      `INSERT INTO world_events (id, run_id, seq, type, source_type, source_id, causation_id, sim_time, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        event.id,
        event.runId,
        event.seq,
        event.type,
        event.source.type,
        event.source.id ?? null,
        event.causationId ?? null,
        event.simTime,
        JSON.stringify(event.payload),
      ]
    );
  }

  async listEvents(runId: string, limit = 100): Promise<WorldEvent[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT id, run_id, seq, type, source_type, source_id, causation_id, sim_time, payload_json, created_at
       FROM world_events
       WHERE run_id = ?
       ORDER BY seq DESC
       LIMIT ?`,
      [runId, limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      runId: String(r.run_id),
      seq: Number(r.seq),
      type: String(r.type),
      simTime: Number(r.sim_time),
      wallTime: new Date(r.created_at).toISOString(),
      source: {
        type: String(r.source_type) as WorldEvent['source']['type'],
        id: r.source_id ? String(r.source_id) : undefined,
      },
      causationId: r.causation_id ? String(r.causation_id) : undefined,
      worldRevision: 0,
      schemaVersion: 1,
      payload:
        typeof r.payload_json === 'string'
          ? (JSON.parse(r.payload_json) as Record<string, unknown>)
          : (r.payload_json as Record<string, unknown>),
    }));
  }

  async upsertTask(task: AgentTaskSummary): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_tasks (
         id, run_id, agent_id, action, target_json, status,
         result_summary, failure_code, created_sim_time, started_sim_time, finished_sim_time
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         result_summary = VALUES(result_summary),
         failure_code = VALUES(failure_code),
         started_sim_time = VALUES(started_sim_time),
         finished_sim_time = VALUES(finished_sim_time)`,
      [
        task.id,
        task.runId,
        task.agentId,
        task.action,
        JSON.stringify({
          targetType: task.targetType,
          targetId: task.targetId ?? null,
          targetPoint: task.targetPoint ?? null,
        }),
        task.state,
        task.resultSummary ?? null,
        task.failureCode ?? null,
        task.createdSimTime,
        task.startedSimTime ?? null,
        task.finishedSimTime ?? null,
      ]
    );
  }

  async saveTrajectorySamples(samples: TrajectorySampleRecord[]): Promise<void> {
    if (samples.length === 0) return;
    const placeholders = samples.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
    const values: unknown[] = [];
    for (const s of samples) {
      values.push(
        s.runId,
        s.agentId,
        s.taskId,
        s.simTime,
        s.x,
        s.z,
        s.zoneId,
        s.sampleType
      );
    }
    await this.db.query(
      `INSERT INTO agent_trajectories (run_id, agent_id, task_id, sim_time, x, z, zone_id, sample_type)
       VALUES ${placeholders}`,
      values
    );
  }

  async listTrajectory(
    runId: string,
    agentId: string,
    limit = 300
  ): Promise<TrajectorySampleRecord[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT run_id, agent_id, task_id, sim_time, x, z, zone_id, sample_type
       FROM agent_trajectories
       WHERE run_id = ? AND agent_id = ?
       ORDER BY id DESC
       LIMIT ?`,
      [runId, agentId, limit]
    );
    return rows.reverse().map((r) => ({
      runId: String(r.run_id),
      agentId: String(r.agent_id),
      taskId: r.task_id ? String(r.task_id) : null,
      simTime: Number(r.sim_time),
      x: Number(r.x),
      z: Number(r.z),
      zoneId: r.zone_id ? String(r.zone_id) : null,
      sampleType: String(r.sample_type) as TrajectorySampleRecord['sampleType'],
    }));
  }

  async saveMemory(memory: AgentMemory): Promise<boolean> {
    const [result] = await this.db.query<mysql.ResultSetHeader>(
      `INSERT IGNORE INTO agent_memories (
         id, run_id, owner_agent_id, kind, source_type, source_event_id, source_agent_id,
         entity_ids_json, tags_json, summary, facts_json, importance, confidence, archived, sim_time
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        memory.id,
        memory.runId,
        memory.ownerAgentId,
        memory.kind,
        memory.sourceType,
        memory.sourceEventId ?? null,
        memory.sourceAgentId ?? null,
        JSON.stringify(memory.entityIds),
        JSON.stringify(memory.tags),
        memory.summary.slice(0, 320),
        JSON.stringify(memory.facts),
        memory.importance,
        memory.confidence,
        memory.archived,
        memory.simTime,
      ]
    );
    return result.affectedRows > 0;
  }

  private mapMemoryRow(r: mysql.RowDataPacket): AgentMemory {
    const parseJson = <T>(val: unknown, fallback: T): T => {
      if (val == null) return fallback;
      return typeof val === 'string' ? (JSON.parse(val) as T) : (val as T);
    };
    return {
      id: String(r.id),
      runId: String(r.run_id),
      ownerAgentId: String(r.owner_agent_id),
      kind: String(r.kind) as AgentMemory['kind'],
      sourceType: String(r.source_type) as AgentMemory['sourceType'],
      sourceEventId: r.source_event_id ? String(r.source_event_id) : null,
      sourceAgentId: r.source_agent_id ? String(r.source_agent_id) : null,
      entityIds: parseJson<string[]>(r.entity_ids_json, []),
      tags: parseJson<string[]>(r.tags_json, []),
      summary: String(r.summary),
      facts: parseJson<Record<string, unknown>>(r.facts_json, {}),
      importance: Number(r.importance),
      confidence: Number(r.confidence),
      archived: Boolean(r.archived),
      simTime: Number(r.sim_time),
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async listMemories(
    runId: string,
    ownerAgentId: string,
    options?: { includeArchived?: boolean; limit?: number }
  ): Promise<AgentMemory[]> {
    const includeArchived = options?.includeArchived ?? false;
    const limit = Math.min(200, Math.max(1, options?.limit ?? 150));
    const whereArchived = includeArchived ? '' : 'AND archived = FALSE';
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_memories
       WHERE run_id = ? AND owner_agent_id = ? ${whereArchived}
       ORDER BY sim_time DESC, created_at DESC
       LIMIT ?`,
      [runId, ownerAgentId, limit]
    );
    return rows.map((r) => this.mapMemoryRow(r));
  }

  async setMemoryArchived(
    runId: string,
    ownerAgentId: string,
    memoryId: string,
    archived: boolean
  ): Promise<AgentMemory | null> {
    await this.db.query(
      `UPDATE agent_memories SET archived = ? WHERE id = ? AND run_id = ? AND owner_agent_id = ?`,
      [archived, memoryId, runId, ownerAgentId]
    );
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_memories WHERE id = ? AND run_id = ? AND owner_agent_id = ? LIMIT 1`,
      [memoryId, runId, ownerAgentId]
    );
    return rows.length > 0 ? this.mapMemoryRow(rows[0]) : null;
  }

  async upsertBelief(belief: AgentBelief): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_beliefs (
         id, run_id, owner_agent_id, association_key, subject_tag, context_tags_json,
         outcome_type, suggested_action, supporting_ids_json, contradicting_ids_json,
         confidence, status, last_updated_sim_time
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         context_tags_json = VALUES(context_tags_json),
         outcome_type = VALUES(outcome_type),
         suggested_action = VALUES(suggested_action),
         supporting_ids_json = VALUES(supporting_ids_json),
         contradicting_ids_json = VALUES(contradicting_ids_json),
         confidence = VALUES(confidence),
         status = VALUES(status),
         last_updated_sim_time = VALUES(last_updated_sim_time)`,
      [
        belief.id,
        belief.runId,
        belief.ownerAgentId,
        belief.associationKey,
        belief.subjectTag,
        JSON.stringify(belief.contextTags),
        belief.outcomeType,
        belief.suggestedAction ?? null,
        JSON.stringify(belief.supportingMemoryIds),
        JSON.stringify(belief.contradictingMemoryIds),
        belief.confidence,
        belief.status,
        belief.lastUpdatedSimTime,
      ]
    );
  }

  private mapBeliefRow(r: mysql.RowDataPacket): AgentBelief {
    const parseJson = <T>(val: unknown, fallback: T): T => {
      if (val == null) return fallback;
      return typeof val === 'string' ? (JSON.parse(val) as T) : (val as T);
    };
    return {
      id: String(r.id),
      runId: String(r.run_id),
      ownerAgentId: String(r.owner_agent_id),
      associationKey: String(r.association_key),
      subjectTag: String(r.subject_tag),
      contextTags: parseJson<string[]>(r.context_tags_json, []),
      outcomeType: String(r.outcome_type),
      suggestedAction: r.suggested_action
        ? (String(r.suggested_action) as AgentBelief['suggestedAction'])
        : undefined,
      supportingMemoryIds: parseJson<string[]>(r.supporting_ids_json, []),
      contradictingMemoryIds: parseJson<string[]>(r.contradicting_ids_json, []),
      confidence: Number(r.confidence),
      status: String(r.status) as AgentBelief['status'],
      lastUpdatedSimTime: Number(r.last_updated_sim_time),
    };
  }

  async listBeliefs(runId: string, ownerAgentId: string): Promise<AgentBelief[]> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_beliefs WHERE run_id = ? AND owner_agent_id = ? ORDER BY last_updated_sim_time DESC`,
      [runId, ownerAgentId]
    );
    return rows.map((r) => this.mapBeliefRow(r));
  }

  async listRunExportData(runId: string) {
    const [decRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_decisions WHERE run_id = ? ORDER BY sim_time ASC, created_at ASC LIMIT 2000`,
      [runId]
    );
    const [msgRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_messages WHERE run_id = ? ORDER BY sim_time ASC, created_at ASC LIMIT 2000`,
      [runId]
    );
    const [memRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_memories WHERE run_id = ? ORDER BY sim_time ASC, created_at ASC LIMIT 2000`,
      [runId]
    );
    const [belRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_beliefs WHERE run_id = ? ORDER BY last_updated_sim_time ASC`,
      [runId]
    );
    const [taskRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT * FROM agent_tasks WHERE run_id = ? ORDER BY created_sim_time ASC LIMIT 2000`,
      [runId]
    );
    const [usageRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT id, agent_id, decision_id, provider, model, status, input_tokens, output_tokens, reserved_micro_usd, actual_micro_usd, latency_ms, created_at
       FROM llm_usage WHERE run_id = ? ORDER BY created_at ASC LIMIT 2000`,
      [runId]
    );
    const [trajRows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT run_id, agent_id, task_id, sim_time, x, z, zone_id, sample_type
       FROM agent_trajectories WHERE run_id = ? ORDER BY id ASC LIMIT 5000`,
      [runId]
    );

    const parseJson = <T>(val: unknown, fallback: T): T => {
      if (val == null) return fallback;
      return typeof val === 'string' ? (JSON.parse(val) as T) : (val as T);
    };

    return {
      decisions: decRows.map((r) => this.mapDecisionRow(r)),
      messages: msgRows.map((r) => ({
        id: String(r.id),
        runId: String(r.run_id),
        senderId: String(r.sender_id),
        senderName: String(r.sender_name),
        recipientId: String(r.recipient_id),
        text: String(r.text),
        simTime: Number(r.sim_time),
        createdAt: new Date(r.created_at).toISOString(),
      })),
      memories: memRows.map((r) => this.mapMemoryRow(r)),
      beliefs: belRows.map((r) => this.mapBeliefRow(r)),
      tasks: taskRows.map((r) => ({
        id: String(r.id),
        runId: String(r.run_id),
        agentId: String(r.agent_id),
        action: String(r.action) as AgentTaskSummary['action'],
        targetType: String(r.target_type) as AgentTaskSummary['targetType'],
        targetId: r.target_id ? String(r.target_id) : undefined,
        targetName: r.target_name ? String(r.target_name) : undefined,
        targetPoint: parseJson(r.target_point_json, undefined),
        state: String(r.state) as AgentTaskSummary['state'],
        navVersion: Number(r.nav_version),
        waypoints: parseJson(r.waypoints_json, []),
        waypointIndex: Number(r.waypoint_index),
        createdSimTime: Number(r.created_sim_time),
        startedSimTime: r.started_sim_time != null ? Number(r.started_sim_time) : undefined,
        finishedSimTime: r.finished_sim_time != null ? Number(r.finished_sim_time) : undefined,
        failureCode: r.failure_code ? String(r.failure_code) : undefined,
        resultSummary: r.result_summary ? String(r.result_summary) : undefined,
      })),
      llmUsage: usageRows.map((r) => ({
        id: String(r.id),
        agentId: String(r.agent_id),
        decisionId: String(r.decision_id),
        provider: String(r.provider),
        model: String(r.model),
        status: String(r.status),
        inputTokens: Number(r.input_tokens),
        outputTokens: Number(r.output_tokens),
        reservedMicroUsd: Number(r.reserved_micro_usd),
        actualMicroUsd: r.actual_micro_usd != null ? Number(r.actual_micro_usd) : null,
        latencyMs: Number(r.latency_ms),
        createdAt: new Date(r.created_at).toISOString(),
      })),
      trajectories: trajRows.map((r) => ({
        runId: String(r.run_id),
        agentId: String(r.agent_id),
        taskId: r.task_id ? String(r.task_id) : null,
        simTime: Number(r.sim_time),
        x: Number(r.x),
        z: Number(r.z),
        zoneId: r.zone_id ? String(r.zone_id) : null,
        sampleType: String(r.sample_type) as TrajectorySampleRecord['sampleType'],
      })),
    };
  }

  async checkIdempotency(
    runId: string,
    scope: string,
    key: string,
    payloadHash: string
  ): Promise<{ exists: boolean; conflict: boolean; result?: unknown }> {
    const [rows] = await this.db.query<mysql.RowDataPacket[]>(
      `SELECT payload_hash, result_json FROM command_receipts
       WHERE run_id = ? AND scope = ? AND idempotency_key = ? LIMIT 1`,
      [runId, scope, key]
    );
    if (rows.length === 0) return { exists: false, conflict: false };
    const existingHash = String(rows[0].payload_hash);
    if (existingHash !== payloadHash) {
      return { exists: true, conflict: true };
    }
    const raw = rows[0].result_json;
    return {
      exists: true,
      conflict: false,
      result: typeof raw === 'string' ? JSON.parse(raw) : raw,
    };
  }

  async recordIdempotency(
    id: string,
    runId: string,
    scope: string,
    key: string,
    payloadHash: string,
    status: string,
    result?: unknown
  ): Promise<void> {
    await this.db.query(
      `INSERT IGNORE INTO command_receipts (id, run_id, scope, idempotency_key, payload_hash, status, result_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        runId,
        scope,
        key,
        payloadHash,
        status,
        result !== undefined ? JSON.stringify(result) : null,
      ]
    );
  }
}

export class InMemoryPersistence implements SimulationPersistence {
  worlds = new Map<string, WorldConfig>();
  profiles: AgentProfile[] = [];
  runs: RunSummaryRecord[] = [];
  snapshots: WorldSnapshot[] = [];
  events: WorldEvent[] = [];
  tasks = new Map<string, AgentTaskSummary>();
  trajectories: TrajectorySampleRecord[] = [];
  decisions: DecisionRecord[] = [];
  messages: AgentMessageRecord[] = [];
  llmUsage: Array<Record<string, unknown>> = [];
  assets = new Map<string, AssetRecord>();
  rules: EventRule[] = [];
  scheduledEffects = new Map<string, ScheduledEffectRecord>();
  memories: AgentMemory[] = [];
  beliefs = new Map<string, AgentBelief>();
  receipts = new Map<string, { payloadHash: string; result?: unknown }>();

  constructor(
    initialWorld?: WorldConfig,
    initialProfiles?: AgentProfile[],
    initialRules?: EventRule[]
  ) {
    if (initialWorld) this.worlds.set(initialWorld.id, structuredClone(initialWorld));
    if (initialProfiles) this.profiles = structuredClone(initialProfiles);
    if (initialRules) this.rules = structuredClone(initialRules);
  }

  async loadWorldConfig(worldId: string): Promise<WorldConfig | null> {
    const w = this.worlds.get(worldId);
    return w ? structuredClone(w) : null;
  }

  async saveWorldConfig(config: WorldConfig): Promise<void> {
    this.worlds.set(config.id, structuredClone(config));
  }

  async loadAgentProfiles(): Promise<AgentProfile[]> {
    return structuredClone(this.profiles);
  }

  async saveAgentProfile(profile: AgentProfile): Promise<void> {
    const idx = this.profiles.findIndex((p) => p.id === profile.id);
    if (idx >= 0) {
      this.profiles[idx] = structuredClone(profile);
    } else {
      this.profiles.push(structuredClone(profile));
    }
  }

  async saveDecision(decision: DecisionRecord): Promise<void> {
    this.decisions.push(structuredClone(decision));
  }

  async listDecisions(runId: string, agentId: string, limit = 30): Promise<DecisionRecord[]> {
    return this.decisions
      .filter((d) => d.runId === runId && d.agentId === agentId)
      .slice(-limit)
      .reverse();
  }

  async saveMessage(message: AgentMessageRecord): Promise<void> {
    this.messages.push(structuredClone(message));
  }

  async listMessages(runId: string, agentId: string, limit = 20): Promise<AgentMessageRecord[]> {
    return this.messages
      .filter((m) => m.runId === runId && m.recipientId === agentId)
      .slice(-limit)
      .reverse();
  }

  async recordLlmUsage(usage: {
    id: string;
    runId: string;
    agentId: string;
    decisionId: string;
    provider: string;
    model: string;
    status: string;
    inputTokens: number;
    outputTokens: number;
    reservedMicroUsd: number;
    actualMicroUsd: number | null;
    latencyMs: number;
  }): Promise<void> {
    this.llmUsage.push(usage);
  }

  async listAssets(): Promise<AssetRecord[]> {
    return Array.from(this.assets.values()).map((a) => structuredClone(a));
  }

  async getAsset(id: string): Promise<AssetRecord | null> {
    const a = this.assets.get(id);
    return a ? structuredClone(a) : null;
  }

  async saveAsset(asset: AssetRecord): Promise<void> {
    this.assets.set(asset.id, structuredClone(asset));
  }

  async deleteAsset(id: string): Promise<void> {
    this.assets.delete(id);
  }

  async listRules(): Promise<EventRule[]> {
    return structuredClone(this.rules);
  }

  async saveRule(_worldId: string, rule: EventRule): Promise<void> {
    const idx = this.rules.findIndex((r) => r.id === rule.id);
    if (idx >= 0) this.rules[idx] = structuredClone(rule);
    else this.rules.push(structuredClone(rule));
  }

  async saveScheduledEffect(effect: ScheduledEffectRecord): Promise<void> {
    this.scheduledEffects.set(effect.dedupKey, structuredClone(effect));
  }

  async listScheduledEffects(runId: string): Promise<ScheduledEffectRecord[]> {
    return Array.from(this.scheduledEffects.values())
      .filter((e) => e.runId === runId)
      .map((e) => structuredClone(e));
  }

  async createRun(params: {
    runId: string;
    worldId: string;
    seed: number;
    status: string;
  }): Promise<void> {
    this.runs.unshift({
      id: params.runId,
      worldId: params.worldId,
      seed: params.seed,
      status: params.status,
      startedAt: new Date().toISOString(),
      endedAt: null,
    });
  }

  async updateRunStatus(runId: string, status: string, ended = false): Promise<void> {
    const run = this.runs.find((r) => r.id === runId);
    if (run) {
      run.status = status;
      if (ended) run.endedAt = new Date().toISOString();
    }
  }

  async listRuns(limit = 20): Promise<RunSummaryRecord[]> {
    return this.runs.slice(0, limit);
  }

  async saveSnapshot(snapshot: WorldSnapshot): Promise<void> {
    this.snapshots.push(structuredClone(snapshot));
  }

  async saveEvent(event: WorldEvent): Promise<void> {
    this.events.push(structuredClone(event));
  }

  async listEvents(runId: string, limit = 100): Promise<WorldEvent[]> {
    return this.events
      .filter((e) => e.runId === runId)
      .slice(-limit)
      .reverse();
  }

  async upsertTask(task: AgentTaskSummary): Promise<void> {
    this.tasks.set(task.id, structuredClone(task));
  }

  async saveTrajectorySamples(samples: TrajectorySampleRecord[]): Promise<void> {
    this.trajectories.push(...samples);
  }

  async listTrajectory(
    runId: string,
    agentId: string,
    limit = 300
  ): Promise<TrajectorySampleRecord[]> {
    return this.trajectories
      .filter((t) => t.runId === runId && t.agentId === agentId)
      .slice(-limit);
  }

  async saveMemory(memory: AgentMemory): Promise<boolean> {
    if (
      memory.sourceEventId &&
      this.memories.some(
        (m) =>
          m.runId === memory.runId &&
          m.ownerAgentId === memory.ownerAgentId &&
          m.sourceEventId === memory.sourceEventId &&
          m.kind === memory.kind
      )
    ) {
      return false;
    }
    this.memories.push(structuredClone(memory));
    return true;
  }

  async listMemories(
    runId: string,
    ownerAgentId: string,
    options?: { includeArchived?: boolean; limit?: number }
  ): Promise<AgentMemory[]> {
    const includeArchived = options?.includeArchived ?? false;
    const limit = Math.min(200, Math.max(1, options?.limit ?? 150));
    return this.memories
      .filter(
        (m) =>
          m.runId === runId &&
          m.ownerAgentId === ownerAgentId &&
          (includeArchived || !m.archived)
      )
      .slice(-limit)
      .reverse()
      .map((m) => structuredClone(m));
  }

  async setMemoryArchived(
    runId: string,
    ownerAgentId: string,
    memoryId: string,
    archived: boolean
  ): Promise<AgentMemory | null> {
    const found = this.memories.find(
      (m) => m.id === memoryId && m.runId === runId && m.ownerAgentId === ownerAgentId
    );
    if (!found) return null;
    found.archived = archived;
    return structuredClone(found);
  }

  async upsertBelief(belief: AgentBelief): Promise<void> {
    this.beliefs.set(
      `${belief.runId}:${belief.ownerAgentId}:${belief.associationKey}`,
      structuredClone(belief)
    );
  }

  async listBeliefs(runId: string, ownerAgentId: string): Promise<AgentBelief[]> {
    return Array.from(this.beliefs.values())
      .filter((b) => b.runId === runId && b.ownerAgentId === ownerAgentId)
      .sort((a, b) => b.lastUpdatedSimTime - a.lastUpdatedSimTime)
      .map((b) => structuredClone(b));
  }

  async listRunExportData(runId: string) {
    return {
      decisions: this.decisions.filter((d) => d.runId === runId).map((d) => structuredClone(d)),
      messages: this.messages.filter((m) => m.runId === runId).map((m) => structuredClone(m)),
      memories: this.memories.filter((m) => m.runId === runId).map((m) => structuredClone(m)),
      beliefs: Array.from(this.beliefs.values())
        .filter((b) => b.runId === runId)
        .map((b) => structuredClone(b)),
      tasks: Array.from(this.tasks.values())
        .filter((t) => t.runId === runId)
        .map((t) => structuredClone(t)),
      llmUsage: this.llmUsage.filter((u) => u.runId === runId).map((u) => ({ ...u })),
      trajectories: this.trajectories
        .filter((t) => t.runId === runId)
        .map((t) => ({ ...t })),
    };
  }

  async checkIdempotency(
    runId: string,
    scope: string,
    key: string,
    payloadHash: string
  ): Promise<{ exists: boolean; conflict: boolean; result?: unknown }> {
    const rec = this.receipts.get(`${runId}:${scope}:${key}`);
    if (!rec) return { exists: false, conflict: false };
    if (rec.payloadHash !== payloadHash) return { exists: true, conflict: true };
    return { exists: true, conflict: false, result: rec.result };
  }

  async recordIdempotency(
    _id: string,
    runId: string,
    scope: string,
    key: string,
    payloadHash: string,
    _status: string,
    result?: unknown
  ): Promise<void> {
    this.receipts.set(`${runId}:${scope}:${key}`, { payloadHash, result });
  }
}
