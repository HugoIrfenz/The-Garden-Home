import type {
  AgentBelief,
  AgentMemory,
  AgentProfile,
  AgentRuntimeState,
  AssetRecord,
  CreateEntityRequest,
  CreateMemoryRequest,
  DecisionRecord,
  EventRule,
  PatchAgentProfileRequest,
  PatchEntityRequest,
  RunMetrics,
  RunScenarioRequest,
  ScheduledEffectRecord,
  TriggerWorldEventRequest,
  WorldEvent,
  WorldPresetSummary,
  WorldSnapshot,
} from '@garden-house/contracts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = (await res.json()) as { data?: T; error?: { message: string } };
  if (!res.ok) {
    throw new Error(body.error?.message ?? `Request failed (${res.status})`);
  }
  return body.data as T;
}

export function fetchWorldState(worldId = 'current'): Promise<WorldSnapshot> {
  return requestJson<WorldSnapshot>(`/api/v1/worlds/${worldId}/state`);
}

export function fetchWorldPresets(): Promise<WorldPresetSummary[]> {
  return requestJson<WorldPresetSummary[]>('/api/v1/worlds');
}

export function selectWorldPreset(worldId: string): Promise<WorldSnapshot> {
  return requestJson<WorldSnapshot>('/api/v1/worlds/select', {
    method: 'POST',
    body: JSON.stringify({ worldId }),
  });
}

export function fetchRunEvents(runId = 'current', limit = 40): Promise<WorldEvent[]> {
  return requestJson<WorldEvent[]>(`/api/v1/runs/${runId}/events?limit=${limit}`);
}

export function sendRunControl(
  action: 'START' | 'PAUSE' | 'RESUME' | 'STEP' | 'SET_SPEED' | 'RESET',
  speedMultiplier?: number
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/runs/current/control`, {
    method: 'POST',
    body: JSON.stringify({ action, speedMultiplier }),
  });
}

export function sendMoveAgent(
  agentId: string,
  target: { x: number; z: number },
  mode: 'walk' | 'relocate' = 'walk'
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/agents/${agentId}/move`, {
    method: 'POST',
    body: JSON.stringify({ target, mode }),
  });
}

export function sendCancelTask(
  agentId: string
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/agents/${agentId}/cancel-task`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchAgentDetail(
  agentId: string
): Promise<AgentRuntimeState & { profile: AgentProfile | null }> {
  return requestJson(`/api/v1/agents/${agentId}`);
}

export function patchAgentProfile(
  agentId: string,
  payload: PatchAgentProfileRequest
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/agents/${agentId}/profile`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function sendAgentMessage(
  agentId: string,
  text: string
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/agents/${agentId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text, senderName: 'Hugo' }),
  });
}

export function fetchAgentDecisions(
  agentId: string,
  limit = 10
): Promise<DecisionRecord[]> {
  return requestJson(`/api/v1/agents/${agentId}/decisions?limit=${limit}`);
}

export function triggerWorldEvent(
  payload: TriggerWorldEventRequest,
  worldId = 'garden_home_v1'
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/worlds/${worldId}/events`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function createEntity(
  payload: CreateEntityRequest,
  worldId = 'garden_home_v1'
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/worlds/${worldId}/entities`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchEntity(
  entityId: string,
  payload: PatchEntityRequest,
  worldId = 'garden_home_v1'
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/worlds/${worldId}/entities/${entityId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteEntity(
  entityId: string,
  expectedConfigVersion: number,
  worldId = 'garden_home_v1'
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(
    `/api/v1/worlds/${worldId}/entities/${entityId}?expectedConfigVersion=${expectedConfigVersion}`,
    { method: 'DELETE' }
  );
}

export function fetchAssets(): Promise<AssetRecord[]> {
  return requestJson('/api/v1/assets');
}

export function uploadGlbAsset(payload: {
  name: string;
  license: string;
  base64Glb: string;
}): Promise<AssetRecord> {
  return requestJson('/api/v1/assets', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchRules(): Promise<EventRule[]> {
  return requestJson('/api/v1/rules');
}

export function patchRule(
  ruleId: string,
  patch: Partial<EventRule>
): Promise<{ commandId: string; runId: string; status: string }> {
  return requestJson(`/api/v1/rules/${ruleId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export function previewRule(
  ruleId: string
): Promise<{ ruleId: string; matchingEntityIds: string[]; conditionPassIds: string[] }> {
  return requestJson(`/api/v1/rules/${ruleId}/preview`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchScheduledEffects(runId = 'current'): Promise<ScheduledEffectRecord[]> {
  return requestJson(`/api/v1/runs/${runId}/scheduled-effects`);
}

export function fetchAgentMemories(
  agentId: string,
  options?: {
    includeArchived?: boolean;
    kind?: string;
    sourceType?: string;
    tag?: string;
  }
): Promise<AgentMemory[]> {
  const params = new URLSearchParams();
  if (options?.includeArchived) params.set('includeArchived', 'true');
  if (options?.kind) params.set('kind', options.kind);
  if (options?.sourceType) params.set('sourceType', options.sourceType);
  if (options?.tag) params.set('tag', options.tag);
  const qs = params.toString();
  return requestJson(`/api/v1/agents/${agentId}/memories${qs ? `?${qs}` : ''}`);
}

export function createAgentMemory(
  agentId: string,
  payload: Partial<CreateMemoryRequest> & { summary: string }
): Promise<AgentMemory> {
  return requestJson(`/api/v1/agents/${agentId}/memories`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function patchAgentMemory(
  agentId: string,
  memoryId: string,
  archived: boolean
): Promise<AgentMemory> {
  return requestJson(`/api/v1/agents/${agentId}/memories/${memoryId}`, {
    method: 'PATCH',
    body: JSON.stringify({ archived }),
  });
}

export function fetchAgentBeliefs(agentId: string): Promise<AgentBelief[]> {
  return requestJson(`/api/v1/agents/${agentId}/beliefs`);
}

export function fetchAgentTrajectory(
  agentId: string,
  limit = 200
): Promise<Array<{ x: number; z: number; simTime: number; zoneId: string | null; sampleType: string }>> {
  return requestJson(`/api/v1/agents/${agentId}/trajectory?limit=${limit}`);
}

export function fetchRunMetrics(runId = 'current'): Promise<RunMetrics> {
  return requestJson(`/api/v1/runs/${runId}/metrics`);
}

export interface ScenarioRunSummary {
  scenarioId: string;
  mode: string;
  seed: number;
  targetAgentId: string;
  stages: Array<{ id: string; label: string; simTime: number; details: Record<string, unknown> }>;
  finalWindowState: { open: boolean; condition: number } | null;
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

export function runControlledScenarioApi(
  payload: Partial<RunScenarioRequest> & { scenarioId: RunScenarioRequest['scenarioId'] }
): Promise<ScenarioRunSummary> {
  return requestJson('/api/v1/scenarios/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getRunExportUrl(runId = 'current', format: 'json' | 'ndjson' = 'json'): string {
  return `/api/v1/runs/${runId}/export?format=${format}`;
}
