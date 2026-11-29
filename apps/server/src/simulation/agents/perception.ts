import type {
  AgentBelief,
  AgentMessageRecord,
  AgentObservation,
  AgentProfile,
  AgentRuntimeState,
  EntityRuntimeState,
  PerceivedAgent,
  PerceivedEntity,
  RetrievedMemoryContext,
} from '@garden-house/contracts';

export function buildAgentObservation(params: {
  agent: AgentRuntimeState;
  profile: AgentProfile;
  allAgents: AgentRuntimeState[];
  entities: EntityRuntimeState[];
  recentMessages: AgentMessageRecord[];
  weather: 'clear' | 'rain' | 'storm';
  floodedZoneIds?: string[];
  simTime: number;
  lastSentText?: string | null;
  relevantMemories?: RetrievedMemoryContext[];
  relevantBeliefs?: AgentBelief[];
}): AgentObservation {
  const {
    agent,
    profile,
    allAgents,
    entities,
    recentMessages,
    weather,
    floodedZoneIds = [],
    simTime,
    lastSentText,
    relevantMemories = [],
    relevantBeliefs = [],
  } = params;
  const radius = profile.perception.radiusMeters;

  const nearbyEntities: PerceivedEntity[] = [];
  for (const entity of entities) {
    const dist = Math.hypot(entity.transform.x - agent.x, entity.transform.z - agent.z);
    const sameZone = agent.zoneId !== null && entity.zoneId === agent.zoneId;
    if (dist <= radius || (sameZone && dist <= radius * 1.35)) {
      nearbyEntities.push({
        id: entity.id,
        name: entity.name,
        type: entity.type,
        zoneId: entity.zoneId,
        x: entity.transform.x,
        z: entity.transform.z,
        tags: [...entity.tags],
        capabilities: [...entity.capabilities],
        state: { ...entity.state },
        distanceMeters: Number(dist.toFixed(2)),
      });
    }
  }

  nearbyEntities.sort((a, b) => a.distanceMeters - b.distanceMeters);
  const boundedEntities = nearbyEntities.slice(0, profile.perception.maxNearbyEntities);

  const nearbyAgents: PerceivedAgent[] = [];
  for (const other of allAgents) {
    if (other.id === agent.id) continue;
    const dist = Math.hypot(other.x - agent.x, other.z - agent.z);
    if (dist <= profile.perception.hearingRadiusMeters) {
      nearbyAgents.push({
        id: other.id,
        displayName: other.displayName,
        zoneId: other.zoneId,
        x: other.x,
        z: other.z,
        distanceMeters: Number(dist.toFixed(2)),
        taskState: other.activeTask?.state ?? 'IDLE',
      });
    }
  }

  nearbyAgents.sort((a, b) => a.distanceMeters - b.distanceMeters);

  const houseRoster = allAgents.map((a) => ({
    id: a.id,
    displayName: a.displayName,
    zoneId: a.zoneId,
    activity: a.activeTask ? `${a.activeTask.action}${a.activeTask.targetId ? `:${a.activeTask.targetId}` : ''}` : 'IDLE',
  }));

  const untidyItems = entities
    .filter((e) => e.state.displaced === true || e.state.dirty === true)
    .map((e) => ({ id: e.id, name: e.name, zoneId: e.zoneId }));

  return {
    simTime,
    zoneId: agent.zoneId,
    weather,
    floodedZoneIds: [...floodedZoneIds],
    nearbyEntities: boundedEntities,
    nearbyAgents,
    recentMessages: recentMessages.slice(0, 5),
    houseRoster,
    untidyItems,
    lastSentText: lastSentText ?? null,
    relevantMemories,
    relevantBeliefs: relevantBeliefs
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
      })),
  };
}
