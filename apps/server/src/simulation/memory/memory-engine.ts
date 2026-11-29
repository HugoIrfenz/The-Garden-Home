import crypto from 'node:crypto';
import type {
  ActionType,
  AgentBelief,
  AgentMemory,
  BeliefStatus,
  EntityRuntimeState,
  RetrievedMemoryContext,
} from '@garden-house/contracts';

export interface RetrievalContext {
  runId: string;
  ownerAgentId: string;
  simTime: number;
  weather: 'clear' | 'rain' | 'storm';
  floodedZoneIds: string[];
  nearbyEntities: Array<{ id: string; type: string; tags: string[]; state: Record<string, unknown> }>;
  candidateTags?: string[];
  limit?: number;
}

export function retrieveScopedMemories(
  scopedMemories: AgentMemory[],
  ctx: RetrievalContext
): RetrievedMemoryContext[] {
  const active = scopedMemories.filter(
    (m) =>
      m.runId === ctx.runId &&
      m.ownerAgentId === ctx.ownerAgentId &&
      !m.archived
  );
  if (active.length === 0) return [];

  const limit = Math.min(8, Math.max(1, ctx.limit ?? 8));
  const nearbyEntityIds = new Set(ctx.nearbyEntities.map((e) => e.id));
  const contextTags = new Set<string>([
    ctx.weather,
    ...(ctx.floodedZoneIds.length > 0 ? ['flood', 'hazard', ...ctx.floodedZoneIds] : []),
    ...(ctx.candidateTags ?? []),
  ]);
  for (const e of ctx.nearbyEntities) {
    contextTags.add(e.type);
    for (const t of e.tags) contextTags.add(t);
    if (e.state.open === true) contextTags.add('open');
    if (e.state.open === false) contextTags.add('closed');
    if (e.state.displaced === true) contextTags.add('displaced');
    if (typeof e.state.condition === 'number' && e.state.condition < 100) {
      contextTags.add('damage');
    }
  }

  const goalTags = new Set<string>();
  if (ctx.weather === 'storm' || ctx.weather === 'rain') {
    goalTags.add('window');
    goalTags.add('fragile');
    goalTags.add('open');
    goalTags.add('damage');
    goalTags.add('close');
  }
  if (ctx.floodedZoneIds.length > 0) {
    goalTags.add('flood');
    goalTags.add('hazard');
  }
  if (contextTags.has('displaced')) {
    goalTags.add('displaced');
    goalTags.add('cleanup');
  }

  const scored = active.map((m) => {
    const exactEntityMatch = m.entityIds.some((id) => nearbyEntityIds.has(id)) ? 1 : 0;
    const tagMatches = m.tags.filter((t) => contextTags.has(t.toLowerCase())).length;
    const tagOverlapFraction = m.tags.length > 0 ? tagMatches / m.tags.length : 0;
    const ageSeconds = Math.max(0, ctx.simTime - m.simTime);
    const recencyDecay = Math.exp(-ageSeconds / 7200);
    const goalMatches = m.tags.filter((t) => goalTags.has(t.toLowerCase())).length;
    const goalRelevance = goalTags.size > 0 ? Math.min(1, goalMatches / Math.max(1, Math.min(3, goalTags.size))) : 0;

    const retrievalScore = Number(
      (
        4 * exactEntityMatch +
        2 * tagOverlapFraction +
        1.5 * m.importance +
        1 * recencyDecay +
        1 * goalRelevance
      ).toFixed(3)
    );

    return { memory: m, retrievalScore };
  });

  scored.sort((a, b) => {
    if (b.retrievalScore !== a.retrievalScore) return b.retrievalScore - a.retrievalScore;
    if (b.memory.simTime !== a.memory.simTime) return b.memory.simTime - a.memory.simTime;
    return a.memory.id.localeCompare(b.memory.id);
  });

  const selected = scored.slice(0, limit);

  // Ensure relevant contradicting evidence is surfaced alongside supporting memories
  const selectedIds = new Set(selected.map((s) => s.memory.id));
  const topContradiction = scored.find(
    (s) =>
      !selectedIds.has(s.memory.id) &&
      s.retrievalScore >= 1.5 &&
      (s.memory.tags.includes('contradiction') || s.memory.tags.includes('intact'))
  );
  if (topContradiction && selected.length === limit) {
    selected[selected.length - 1] = topContradiction;
  }

  return selected.map(({ memory, retrievalScore }) => ({
    id: memory.id,
    kind: memory.kind,
    sourceType: memory.sourceType,
    sourceAgentId: memory.sourceAgentId ?? null,
    entityIds: [...memory.entityIds],
    tags: [...memory.tags],
    summary: memory.summary,
    importance: memory.importance,
    confidence: memory.confidence,
    retrievalScore,
    simTime: memory.simTime,
  }));
}

interface BeliefTemplate {
  associationKey: string;
  subjectTag: string;
  contextTags: string[];
  outcomeType: string;
  suggestedAction: ActionType;
  isSupporting: (m: AgentMemory) => boolean;
  isContradicting: (m: AgentMemory) => boolean;
}

const GENERIC_BELIEF_TEMPLATES: BeliefTemplate[] = [
  {
    associationKey: 'storm_open_window_damage',
    subjectTag: 'window',
    contextTags: ['storm', 'fragile', 'openable'],
    outcomeType: 'object_damage',
    suggestedAction: 'CLOSE',
    isSupporting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return (
        (t.has('storm') || t.has('rain')) &&
        (t.has('window') || t.has('fragile')) &&
        (t.has('damage') || t.has('prevented'))
      );
    },
    isContradicting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return t.has('storm') && t.has('open') && (t.has('unharmed') || t.has('contradiction'));
    },
  },
  {
    associationKey: 'mess_cleanup_restores',
    subjectTag: 'tidy',
    contextTags: ['displaced', 'mess'],
    outcomeType: 'order_restored',
    suggestedAction: 'CLEAN_UP',
    isSupporting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return (t.has('displaced') || t.has('mess') || t.has('cleanup')) && (t.has('restored') || t.has('cleaned') || t.has('cleanup'));
    },
    isContradicting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return t.has('cleanup') && t.has('failed');
    },
  },
  {
    associationKey: 'flood_zone_hazard',
    subjectTag: 'flood',
    contextTags: ['flood', 'hazard'],
    outcomeType: 'zone_blocked',
    suggestedAction: 'COMMUNICATE',
    isSupporting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return t.has('flood') && !t.has('contradiction');
    },
    isContradicting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return t.has('flood') && t.has('contradiction');
    },
  },
  {
    associationKey: 'cctv_storm_monitoring',
    subjectTag: 'cctv',
    contextTags: ['cctv', 'storm', 'security'],
    outcomeType: 'situational_check',
    suggestedAction: 'INSPECT',
    isSupporting: (m) => {
      const t = new Set(m.tags.map((x) => x.toLowerCase()));
      return t.has('cctv') && (t.has('storm') || t.has('flood') || t.has('alert'));
    },
    isContradicting: () => false,
  },
];

export function consolidateAgentBeliefs(params: {
  runId: string;
  ownerAgentId: string;
  memories: AgentMemory[];
  existingBeliefs: AgentBelief[];
  simTime: number;
}): AgentBelief[] {
  const { runId, ownerAgentId, memories, existingBeliefs, simTime } = params;
  const active = memories.filter(
    (m) => m.runId === runId && m.ownerAgentId === ownerAgentId && !m.archived
  );
  const existingMap = new Map(existingBeliefs.map((b) => [b.associationKey, b]));
  const updated: AgentBelief[] = [];

  for (const tpl of GENERIC_BELIEF_TEMPLATES) {
    const supporting = active.filter(tpl.isSupporting).map((m) => m.id);
    const contradicting = active.filter(tpl.isContradicting).map((m) => m.id);
    const prev = existingMap.get(tpl.associationKey);

    if (supporting.length === 0 && contradicting.length === 0) {
      if (prev && prev.status !== 'ARCHIVED') {
        updated.push({
          ...prev,
          supportingMemoryIds: [],
          contradictingMemoryIds: [],
          confidence: 0.5,
          status: 'ARCHIVED',
          lastUpdatedSimTime: simTime,
        });
      }
      continue;
    }

    const supportWeight = supporting.length;
    const contradictWeight = contradicting.length;
    const confidence = Number(((supportWeight + 1) / (supportWeight + contradictWeight + 2)).toFixed(3));
    const status: BeliefStatus =
      contradictWeight > 0
        ? 'CONTESTED'
        : supportWeight >= 2
          ? 'SUPPORTED'
          : 'TENTATIVE';

    updated.push({
      id: prev?.id ?? crypto.randomUUID(),
      runId,
      ownerAgentId,
      associationKey: tpl.associationKey,
      subjectTag: tpl.subjectTag,
      contextTags: [...tpl.contextTags],
      outcomeType: tpl.outcomeType,
      suggestedAction: tpl.suggestedAction,
      supportingMemoryIds: supporting,
      contradictingMemoryIds: contradicting,
      confidence,
      status,
      lastUpdatedSimTime: simTime,
    });
  }

  return updated;
}

export function createWindowDamageMemory(params: {
  runId: string;
  ownerAgentId: string;
  sourceEventId: string;
  entity: EntityRuntimeState;
  weather: 'clear' | 'rain' | 'storm';
  before: number;
  after: number;
  simTime: number;
  directlyWitnessedWeather: boolean;
  sourceType?: AgentMemory['sourceType'];
}): AgentMemory {
  const {
    runId,
    ownerAgentId,
    sourceEventId,
    entity,
    weather,
    before,
    after,
    simTime,
    directlyWitnessedWeather,
    sourceType = 'OBSERVATION',
  } = params;

  const tags = Array.from(
    new Set([
      ...(directlyWitnessedWeather ? [weather, 'open'] : []),
      'window',
      ...entity.tags.filter((t) => ['fragile', 'weather-sensitive', 'openable'].includes(t)),
      'damage',
    ])
  );

  const summary = directlyWitnessedWeather
    ? `Observed ${entity.name} condition drop from ${before} to ${after} during ${weather} while open.`
    : `Noticed ${entity.name} condition is damaged (${after}).`;

  return {
    id: crypto.randomUUID(),
    runId,
    ownerAgentId,
    kind: 'EPISODIC',
    sourceType,
    sourceEventId,
    sourceAgentId: null,
    entityIds: [entity.id],
    tags,
    summary,
    facts: directlyWitnessedWeather
      ? {
          weather,
          objectOpen: entity.state.open === true,
          conditionBefore: before,
          conditionAfter: after,
        }
      : {
          conditionAfter: after,
          partialObservation: true,
        },
    importance: directlyWitnessedWeather ? 0.92 : 0.68,
    confidence: 1.0,
    simTime,
    createdAt: new Date().toISOString(),
    archived: false,
  };
}

export function createActionMemory(params: {
  runId: string;
  ownerAgentId: string;
  sourceEventId: string;
  action: ActionType;
  entity: EntityRuntimeState;
  weather: 'clear' | 'rain' | 'storm';
  simTime: number;
}): AgentMemory | null {
  const { runId, ownerAgentId, sourceEventId, action, entity, weather, simTime } = params;

  if (action === 'CLOSE' && entity.type === 'window') {
    const tags = ['window', 'closed', weather, ...(entity.tags.includes('fragile') ? ['fragile'] : [])];
    return {
      id: crypto.randomUUID(),
      runId,
      ownerAgentId,
      kind: 'PROCEDURAL',
      sourceType: 'ACTION_RESULT',
      sourceEventId,
      sourceAgentId: null,
      entityIds: [entity.id],
      tags,
      summary: `Closed ${entity.name} during ${weather} weather.`,
      facts: { action, weather, objectOpenAfter: false, condition: entity.state.condition ?? 100 },
      importance: weather === 'storm' ? 0.85 : 0.65,
      confidence: 1.0,
      simTime,
      createdAt: new Date().toISOString(),
      archived: false,
    };
  }

  if (action === 'CLEAN_UP') {
    return {
      id: crypto.randomUUID(),
      runId,
      ownerAgentId,
      kind: 'PROCEDURAL',
      sourceType: 'ACTION_RESULT',
      sourceEventId,
      sourceAgentId: null,
      entityIds: [entity.id],
      tags: ['cleanup', 'restored', 'displaced', ...entity.tags.slice(0, 3)],
      summary: `Cleaned up and restored ${entity.name}.`,
      facts: { action, zoneId: entity.zoneId },
      importance: 0.65,
      confidence: 1.0,
      simTime,
      createdAt: new Date().toISOString(),
      archived: false,
    };
  }

  if (action === 'INSPECT') {
    return {
      id: crypto.randomUUID(),
      runId,
      ownerAgentId,
      kind: 'EPISODIC',
      sourceType: 'ACTION_RESULT',
      sourceEventId,
      sourceAgentId: null,
      entityIds: [entity.id],
      tags: [
        entity.type,
        weather,
        ...entity.tags.slice(0, 4),
        ...(typeof entity.state.condition === 'number' && entity.state.condition < 100 ? ['damage'] : []),
      ],
      summary: `Inspected ${entity.name} in ${entity.zoneId} (${weather}).`,
      facts: { action, weather, state: { ...entity.state } },
      importance: entity.tags.includes('novel') || entity.type === 'cctv_desk' ? 0.78 : 0.55,
      confidence: 1.0,
      simTime,
      createdAt: new Date().toISOString(),
      archived: false,
    };
  }

  return null;
}

export function createSocialSharedMemory(params: {
  runId: string;
  recipientAgentId: string;
  senderAgentId: string;
  senderName: string;
  sourceMessageId: string;
  text: string;
  senderBeliefs: AgentBelief[];
  senderMemories: AgentMemory[];
  simTime: number;
}): AgentMemory | null {
  const {
    runId,
    recipientAgentId,
    senderAgentId,
    senderName,
    sourceMessageId,
    text,
    senderBeliefs,
    senderMemories,
    simTime,
  } = params;
  const lower = text.toLowerCase();

  // Share bounded relevant topic/belief context, never the sender's entire memory bank
  const tags = new Set<string>(['social']);
  const entityIds = new Set<string>();
  let matchedBelief: AgentBelief | undefined;

  if (lower.includes('window') || lower.includes('storm') || lower.includes('damage') || lower.includes('close')) {
    tags.add('storm');
    tags.add('window');
    if (lower.includes('damage') || lower.includes('broke') || lower.includes('crack')) tags.add('damage');
    if (lower.includes('open')) tags.add('open');
    matchedBelief = senderBeliefs.find((b) => b.associationKey === 'storm_open_window_damage' && b.status !== 'ARCHIVED');
  }
  if (lower.includes('flood') || lower.includes('water')) {
    tags.add('flood');
    tags.add('hazard');
    matchedBelief = matchedBelief ?? senderBeliefs.find((b) => b.associationKey === 'flood_zone_hazard');
  }
  if (lower.includes('mess') || lower.includes('pillow') || lower.includes('clean') || lower.includes('tidy')) {
    tags.add('displaced');
    tags.add('mess');
  }

  if (matchedBelief) {
    for (const t of matchedBelief.contextTags) tags.add(t);
    tags.add(matchedBelief.subjectTag);
    for (const memId of matchedBelief.supportingMemoryIds.slice(-2)) {
      const m = senderMemories.find((x) => x.id === memId);
      if (m) {
        for (const eid of m.entityIds) entityIds.add(eid);
        for (const mt of m.tags) tags.add(mt);
      }
    }
  }

  // Only persist SOCIAL memory when the message carries meaningful factual/household information
  if (tags.size <= 1 && !matchedBelief) {
    return null;
  }

  return {
    id: crypto.randomUUID(),
    runId,
    ownerAgentId: recipientAgentId,
    kind: 'SOCIAL',
    sourceType: 'MESSAGE',
    sourceEventId: sourceMessageId,
    sourceAgentId: senderAgentId,
    entityIds: Array.from(entityIds),
    tags: Array.from(tags),
    summary: `${senderName} reported: "${text.slice(0, 220)}"`,
    facts: {
      reportedBy: senderAgentId,
      reportedBeliefKey: matchedBelief?.associationKey ?? null,
    },
    importance: matchedBelief ? 0.78 : 0.62,
    confidence: 0.7, // Social report has lower confidence than direct observation
    simTime,
    createdAt: new Date().toISOString(),
    archived: false,
  };
}
