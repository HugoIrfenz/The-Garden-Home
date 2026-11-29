import type {
  ActionType,
  AgentObservation,
  AgentProfile,
  AgentRuntimeState,
  CandidateAction,
  EntityRuntimeState,
  ScoreComponents,
  ZoneDefinition,
} from '@garden-house/contracts';

export interface CandidateGeneratorInput {
  agent: AgentRuntimeState;
  profile: AgentProfile;
  observation: AgentObservation;
  allAgents: AgentRuntimeState[];
  allEntities: EntityRuntimeState[];
  zones: ZoneDefinition[];
  recentActionKeys: string[];
  lastSentMessage?: { recipientId: string; text: string; simTime: number } | null;
  yieldFloor?: boolean;
  maxCandidates?: number;
}

export function computeInitiativeScore(profile: AgentProfile): number {
  const { sociability, solitude, playfulness } = profile.traits;
  return Number((sociability * 0.55 + (100 - solitude) * 0.25 + playfulness * 0.2).toFixed(2));
}

export function generateCandidateActions(input: CandidateGeneratorInput): CandidateAction[] {
  const {
    agent,
    profile,
    observation,
    allAgents,
    allEntities,
    zones,
    recentActionKeys,
    lastSentMessage,
    yieldFloor = false,
    maxCandidates = 16,
  } = input;

  const candidates: CandidateAction[] = [];

  const freshMessages = observation.recentMessages.filter(
    (m) => observation.simTime - m.simTime <= 240
  );
  const operatorMsgBlob = freshMessages
    .filter((m) => m.senderId === 'operator')
    .map((m) => m.text.toLowerCase())
    .join(' ');
  const willingToFollowPeerInvite =
    agent.needs.energy >= 45 &&
    !(profile.traits.solitude >= 85 && agent.needs.energy < 60);
  const sentLower = lastSentMessage?.text.toLowerCase() ?? '';
  const recentlyDeclined =
    lastSentMessage &&
    observation.simTime - lastSentMessage.simTime <= 180 &&
    (sentLower.includes('tired') ||
      sentLower.includes('later') ||
      sentLower.includes('pass') ||
      sentLower.includes('alone') ||
      sentLower.includes('quiet') ||
      sentLower.includes('...no'));

  const peerInviteBlob =
    willingToFollowPeerInvite && !recentlyDeclined
      ? freshMessages
          .filter((m) => {
            if (m.senderId === 'operator') return false;
            const sender = allAgents.find((a) => a.id === m.senderId);
            if (!sender) return false;
            // Only follow if sender hasn't already wandered off to sleep/alone
            return sender.activeTask?.action !== 'REST';
          })
          .map((m) => m.text.toLowerCase())
          .join(' ')
      : '';
  const sentInviteBlob =
    lastSentMessage && observation.simTime - lastSentMessage.simTime <= 180
      ? lastSentMessage.text.toLowerCase()
      : '';
  const freshMsgBlob = [operatorMsgBlob, peerInviteBlob, sentInviteBlob]
    .filter(Boolean)
    .join(' ');
  const allFreshBlob = freshMessages.map((m) => m.text.toLowerCase()).join(' ');

  // Hangout dwell: if a conversation partner is right here in the same room, stay and enjoy their company
  const partnerHere = observation.nearbyAgents.some(
    (other) =>
      other.zoneId === agent.zoneId &&
      ((lastSentMessage &&
        other.id === lastSentMessage.recipientId &&
        observation.simTime - lastSentMessage.simTime <= 180) ||
        freshMessages.some((m) => m.senderId === other.id))
  );

  const floodedZones = new Set(observation.floodedZoneIds ?? []);

  // 1. Entity-based candidates from bounded perception (plus home, hazard, or message-referenced entities)
  const perceivedIds = new Set(observation.nearbyEntities.map((e) => e.id));
  const candidateEntities = observation.nearbyEntities.filter((e) => !floodedZones.has(e.zoneId));
  for (const e of allEntities) {
    if (perceivedIds.has(e.id) || floodedZones.has(e.zoneId)) continue;
    const isHome = e.zoneId === profile.homeZoneId;
    const isSharedHighlight = e.type === 'tv' || e.type === 'stove';
    const isUntidy = e.state.displaced === true && profile.traits.orderliness >= 65;
    const isOpenWindowInBadWeather =
      e.type === 'window' &&
      e.state.open === true &&
      (observation.weather === 'storm' || observation.weather === 'rain');
    const isCctvAlert =
      e.type === 'cctv_desk' &&
      ((e.state.status && e.state.status !== 'all_clear') ||
        floodedZones.size > 0 ||
        observation.weather === 'storm') &&
      profile.traits.securityAwareness >= 65;
    const isMentioned =
      freshMsgBlob.length > 0 &&
      (freshMsgBlob.includes(e.type.toLowerCase()) ||
        freshMsgBlob.includes(e.name.toLowerCase()) ||
        (freshMsgBlob.includes('watch') && e.type === 'tv') ||
        (freshMsgBlob.includes('eat') && (e.type === 'table' || e.type === 'fridge')) ||
        (freshMsgBlob.includes('cook') && e.type === 'stove'));
    if (
      (isHome && candidateEntities.length < 16) ||
      isSharedHighlight ||
      isMentioned ||
      isUntidy ||
      isOpenWindowInBadWeather ||
      isCctvAlert
    ) {
      const dist = Math.hypot(e.transform.x - agent.x, e.transform.z - agent.z);
      candidateEntities.push({
        id: e.id,
        name: e.name,
        type: e.type,
        zoneId: e.zoneId,
        x: e.transform.x,
        z: e.transform.z,
        tags: e.tags,
        capabilities: e.capabilities,
        state: e.state,
        distanceMeters: Number(dist.toFixed(2)),
      });
    }
  }

  for (const entity of candidateEntities) {
    for (const cap of entity.capabilities) {
      if (!isCapabilityCurrentlyLegal(cap, entity.state, observation.simTime)) continue;
      if (cap === 'REST') {
        const fullEnt = allEntities.find((e) => e.id === entity.id);
        if (fullEnt?.reservedByAgentId && fullEnt.reservedByAgentId !== agent.id) continue;
      }
      if (cap === 'CLEAN_UP' || cap === 'CLOSE' || cap === 'OPEN') {
        const alreadyClaimed = allAgents.some(
          (other) =>
            other.id !== agent.id &&
            other.activeTask?.action === cap &&
            other.activeTask?.targetId === entity.id
        );
        if (alreadyClaimed) continue;
      }

      const key = `${cap}:${entity.id}`;
      const entityMentionBoost = computeEntityInstructionBoost(entity.type, entity.name, cap, freshMsgBlob);
      const dwellBonus =
        partnerHere && entity.zoneId === agent.zoneId && (cap === 'OBSERVE' || cap === 'REST')
          ? 16
          : 0;
      const hazardBoost =
        cap === 'CLOSE' && entity.type === 'window' && entity.state.open === true
          ? observation.weather === 'storm'
            ? 48
            : observation.weather === 'rain'
              ? 24
              : 0
          : cap === 'INSPECT' &&
              entity.type === 'cctv_desk' &&
              (floodedZones.size > 0 || observation.weather === 'storm')
            ? 24
            : 0;
      const score = scoreCandidate({
        action: cap,
        tags: entity.tags,
        distanceMeters: entity.distanceMeters,
        profile,
        needs: agent.needs,
        weather: observation.weather,
        zone: zones.find((z) => z.id === entity.zoneId),
        repetitionCount: recentActionKeys.filter((k) => k === key).length,
        socialBoost: entityMentionBoost + dwellBonus + hazardBoost,
        entityId: entity.id,
        relevantMemories: observation.relevantMemories,
        relevantBeliefs: observation.relevantBeliefs,
      });

      candidates.push({
        candidateId: `cand_${cap.toLowerCase()}_${entity.id}`,
        action: cap,
        targetType: 'ENTITY',
        targetId: entity.id,
        targetName: entity.name,
        targetPoint: { x: entity.x, z: entity.z },
        estimatedDistanceMeters: entity.distanceMeters,
        score,
        summary: `${cap} ${entity.name}`,
      });
    }
  }

  // 2. Social communication with nearby or mentioned residents
  // Listen to 1-3 messages without pileup: only the newest direct peer message triggers a reply boost,
  // and skip reply boost if this agent just spoke in their previous action.
  const justSpoke = recentActionKeys[0]?.startsWith('COMMUNICATE:') ?? false;
  const newestDirectPeerMsg = freshMessages.find(
    (m) => m.senderId !== 'operator' && m.senderId !== 'system' && m.recipientId === agent.id
  );
  const primaryReplyTargetId = !justSpoke ? newestDirectPeerMsg?.senderId : undefined;

  const commTargets = new Map<
    string,
    { id: string; displayName: string; x: number; z: number; dist: number; boost: number }
  >();
  for (const other of observation.nearbyAgents.slice(0, 3)) {
    const mentioned = allFreshBlob.includes(other.displayName.toLowerCase());
    const alreadyReplied = recentActionKeys.includes(`COMMUNICATE:${other.id}`);
    const shouldReply = primaryReplyTargetId === other.id && !alreadyReplied;
    commTargets.set(other.id, {
      id: other.id,
      displayName: other.displayName,
      x: other.x,
      z: other.z,
      dist: other.distanceMeters,
      boost: (mentioned ? 48 : 0) + (shouldReply ? 65 : 10),
    });
  }
  for (const other of allAgents) {
    if (other.id === agent.id || commTargets.has(other.id)) continue;
    const mentioned =
      allFreshBlob.includes(other.displayName.toLowerCase()) ||
      allFreshBlob.includes('everyone');
    const alreadyReplied = recentActionKeys.includes(`COMMUNICATE:${other.id}`);
    const shouldReply = primaryReplyTargetId === other.id && !alreadyReplied;

    // Count how many people are already in the target's room to avoid bedroom dogpiles
    const occupantsInOtherRoom = allAgents.filter((a) => a.zoneId === other.zoneId).length;
    const otherZone = zones.find((z) => z.id === other.zoneId);
    const isPrivateCrowded =
      Boolean(otherZone?.tags.includes('private')) && occupantsInOtherRoom >= 2;

    const wantsToVisit =
      !isPrivateCrowded &&
      agent.needs.social < 85 &&
      !recentActionKeys.some((k) => k.startsWith('COMMUNICATE:')) &&
      (profile.traits.sociability >= 55 || agent.needs.social < 70);

    if (mentioned || shouldReply || wantsToVisit) {
      const dist = Number(Math.hypot(other.x - agent.x, other.z - agent.z).toFixed(2));
      commTargets.set(other.id, {
        id: other.id,
        displayName: other.displayName,
        x: other.x,
        z: other.z,
        dist,
        boost:
          (mentioned ? 55 : 0) +
          (shouldReply ? 65 : 0) +
          (wantsToVisit ? 14 : 0) -
          (isPrivateCrowded ? 25 : 0),
      });
    }
  }

  const alreadySpokeAboutFlood =
    lastSentMessage &&
    observation.simTime - lastSentMessage.simTime <= 180 &&
    (sentLower.includes('flood') || sentLower.includes('water') || sentLower.includes('garden'));
  const peerAlreadyWarnedInRoom = freshMessages.some(
    (m) =>
      m.senderId !== 'operator' &&
      m.senderId !== 'system' &&
      (m.text.toLowerCase().includes('flood') || m.text.toLowerCase().includes('storm')) &&
      observation.nearbyAgents.some((a) => a.id === m.senderId && a.zoneId === agent.zoneId)
  );
  const allInSameRoom =
    observation.houseRoster !== undefined &&
    observation.houseRoster.every((r) => r.zoneId === agent.zoneId);
  const disasterTalkBoost =
    (floodedZones.size > 0 || observation.weather === 'storm') &&
    !alreadySpokeAboutFlood &&
    !peerAlreadyWarnedInRoom &&
    !allInSameRoom
      ? floodedZones.size > 0
        ? 22
        : 10
      : 0;
  const turnTakingPenalty = yieldFloor ? -45 : 0;

  for (const other of commTargets.values()) {
    const key = `COMMUNICATE:${other.id}`;
    const score = scoreCandidate({
      action: 'COMMUNICATE',
      tags: ['social'],
      distanceMeters: other.dist,
      profile,
      needs: agent.needs,
      weather: observation.weather,
      zone: undefined,
      repetitionCount: recentActionKeys.filter((k) => k === key).length,
      socialBoost: other.boost + disasterTalkBoost + turnTakingPenalty,
    });
    candidates.push({
      candidateId: `cand_communicate_${other.id}`,
      action: 'COMMUNICATE',
      targetType: 'AGENT',
      targetId: other.id,
      targetName: other.displayName,
      targetPoint: { x: other.x, z: other.z },
      estimatedDistanceMeters: other.dist,
      score,
      summary: `Talk with ${other.displayName}`,
    });
  }

  // 3. Zone exploration / relocation candidates
  for (const zone of zones) {
    if (zone.id === agent.zoneId || floodedZones.has(zone.id)) continue;
    const cx = (zone.bounds.minX + zone.bounds.maxX) / 2;
    const cz = (zone.bounds.minZ + zone.bounds.maxZ) / 2;
    const dist = Number(Math.hypot(cx - agent.x, cz - agent.z).toFixed(2));
    const key = `MOVE_TO:${zone.id}`;
    const zoneMentioned =
      freshMsgBlob.length > 0 &&
      (freshMsgBlob.includes(zone.name.toLowerCase()) ||
        freshMsgBlob.includes(zone.id.replace('bedroom_', '').toLowerCase()));

    const occupants = allAgents.filter((a) => a.zoneId === zone.id).length;
    const isPrivateCrowded = zone.tags.includes('private') && occupants >= 2;
    const isSharedGathering = !zone.tags.includes('private') && occupants >= 1;

    const score = scoreCandidate({
      action: 'MOVE_TO',
      tags: zone.tags,
      distanceMeters: dist,
      profile,
      needs: agent.needs,
      weather: observation.weather,
      zone,
      repetitionCount: recentActionKeys.filter((k) => k === key).length,
      socialBoost:
        (zoneMentioned ? 48 : 0) +
        (isSharedGathering ? 12 : 0) -
        (isPrivateCrowded ? 28 : 0),
    });

    candidates.push({
      candidateId: `cand_move_${zone.id}`,
      action: 'MOVE_TO',
      targetType: 'ZONE',
      targetId: zone.id,
      targetName: zone.name,
      targetPoint: { x: cx, z: cz },
      estimatedDistanceMeters: dist,
      score,
      summary: `Go to ${zone.name}`,
    });
  }

  // Sort by utility descending, keep diverse top options, always include WAIT
  candidates.sort((a, b) => b.score.total - a.score.total);
  const selected = candidates.slice(0, Math.max(1, maxCandidates - 1));

  const huddledInDisaster =
    (floodedZones.size > 0 || observation.weather === 'storm') &&
    observation.nearbyAgents.filter((a) => a.zoneId === agent.zoneId).length >= 2;

  const waitScore = scoreCandidate({
    action: 'WAIT',
    tags: ['quiet'],
    distanceMeters: 0,
    profile,
    needs: agent.needs,
    weather: observation.weather,
    zone: zones.find((z) => z.id === agent.zoneId),
    repetitionCount: recentActionKeys.filter((k) => k === 'WAIT').length,
    socialBoost: (partnerHere ? 18 : 0) + (huddledInDisaster ? 14 : 0),
  });

  selected.push({
    candidateId: 'cand_wait',
    action: 'WAIT',
    targetType: 'NONE',
    estimatedDistanceMeters: 0,
    score: waitScore,
    summary: 'Stay and relax briefly',
  });

  return selected;
}

function computeEntityInstructionBoost(
  entityType: string,
  entityName: string,
  cap: ActionType,
  msgBlob: string
): number {
  if (!msgBlob) return 0;
  if ((msgBlob.includes('tv') || msgBlob.includes('watch')) && entityType === 'tv' && (cap === 'OBSERVE' || cap === 'INSPECT')) {
    return 52;
  }
  if ((msgBlob.includes('sofa') || msgBlob.includes('couch') || msgBlob.includes('rest')) && (entityType === 'sofa' || entityType === 'bed') && cap === 'REST') {
    return 44;
  }
  if ((msgBlob.includes('cook') || msgBlob.includes('eat') || msgBlob.includes('food')) && (entityType === 'stove' || entityType === 'table' || entityType === 'fridge')) {
    return 48;
  }
  if (msgBlob.includes('paint') && entityType === 'easel') return 48;
  if (msgBlob.includes('cctv') && entityType === 'cctv_desk') return 48;
  if (msgBlob.includes('clean') && cap === 'CLEAN_UP') return 50;
  if (msgBlob.includes(entityName.toLowerCase())) return 44;
  return 0;
}

function isCapabilityCurrentlyLegal(
  action: ActionType,
  state: Record<string, string | number | boolean>,
  simTime: number
): boolean {
  if (action === 'OPEN') return state.open === false;
  if (action === 'CLOSE') return state.open === true;
  if (action === 'DISPLACE') {
    if (state.displaced === true) return false;
    const last = typeof state.lastDisplacedSimTime === 'number' ? state.lastDisplacedSimTime : -9999;
    return simTime - last >= 120;
  }
  if (action === 'CLEAN_UP') return state.displaced === true || state.dirty === true;
  return true;
}

function scoreCandidate(params: {
  action: ActionType;
  tags: string[];
  distanceMeters: number;
  profile: AgentProfile;
  needs: AgentRuntimeState['needs'];
  weather: 'clear' | 'rain' | 'storm';
  zone: ZoneDefinition | undefined;
  repetitionCount: number;
  socialBoost?: number;
  entityId?: string;
  relevantMemories?: AgentObservation['relevantMemories'];
  relevantBeliefs?: AgentObservation['relevantBeliefs'];
}): ScoreComponents {
  const {
    action,
    tags,
    distanceMeters,
    profile,
    needs,
    weather,
    zone,
    repetitionCount,
    socialBoost = 0,
    entityId,
    relevantMemories = [],
    relevantBeliefs = [],
  } = params;
  const traits = profile.traits;

  let needBenefit = 0;
  if (action === 'REST') {
    needBenefit =
      needs.energy < 50 ? (60 - needs.energy) * 0.85 : Math.max(0, (100 - needs.energy) * 0.18);
  } else if (action === 'INSPECT' || action === 'OBSERVE') {
    needBenefit = Math.max(0, (100 - needs.stimulation) * 0.35) + traits.curiosity * 0.22;
  } else if (action === 'COMMUNICATE') {
    needBenefit =
      needs.social >= 88
        ? 2
        : Math.max(0, (95 - needs.social) * 0.55) + traits.sociability * 0.22;
  } else if (action === 'DISPLACE') {
    needBenefit = traits.playfulness * 0.52 - traits.orderliness * 0.3;
  } else if (action === 'CLEAN_UP') {
    needBenefit = 22 + traits.orderliness * 0.5 + traits.responsibility * 0.35;
  } else if (action === 'CLOSE') {
    needBenefit = traits.caution * 0.35 + (weather !== 'clear' ? 20 : 0);
  } else if (action === 'OPEN') {
    needBenefit = weather === 'clear' ? traits.curiosity * 0.2 : 0;
  } else if (action === 'MOVE_TO') {
    const isSocialZone = zone?.tags.includes('social') || zone?.tags.includes('nature');
    needBenefit =
      traits.curiosity * 0.2 +
      (isSocialZone ? Math.max(0, (80 - needs.social) * 0.3) + traits.sociability * 0.15 : 0) +
      (zone?.indoor ? 4 : 0);
  } else if (action === 'WAIT') {
    needBenefit = 8 + (needs.energy > 75 ? 4 : 0);
  }

  let preferenceMatch = 0;
  for (const tag of tags) {
    if (profile.preferences.preferredTags.includes(tag)) preferenceMatch += 9;
    if (profile.preferences.avoidTags.includes(tag)) preferenceMatch -= 14;
  }

  const noveltyBenefit =
    tags.includes('novel') || tags.includes('landmark') || tags.includes('creative')
      ? profile.preferences.noveltyWeight * 22
      : 0;

  let relevantMemoryBenefit = 0;
  for (const belief of relevantBeliefs) {
    if (belief.status === 'ARCHIVED' || belief.suggestedAction !== action) continue;
    if (action === 'CLOSE' && (weather === 'storm' || weather === 'rain') && (tags.includes('fragile') || tags.includes('window') || tags.includes('openable'))) {
      const statusWeight =
        belief.status === 'SUPPORTED' ? 34 : belief.status === 'CONTESTED' ? 14 : 22;
      relevantMemoryBenefit += belief.confidence * statusWeight;
    } else if (action === 'CLEAN_UP' && (tags.includes('soft') || tags.includes('mess') || belief.subjectTag === 'tidy')) {
      relevantMemoryBenefit += belief.confidence * 16;
    } else if (action === 'INSPECT' && (tags.includes('cctv') || tags.includes('security') || tags.includes('novel'))) {
      relevantMemoryBenefit += belief.confidence * 14;
    } else if (action === 'COMMUNICATE' && belief.subjectTag === 'flood') {
      relevantMemoryBenefit += belief.confidence * 10;
    }
  }
  if (entityId && relevantMemories.length > 0) {
    for (const mem of relevantMemories) {
      if (!mem.entityIds.includes(entityId)) continue;
      if (action === 'CLOSE' && (weather === 'storm' || weather === 'rain') && mem.tags.includes('damage')) {
        relevantMemoryBenefit += 14 * mem.confidence;
        break;
      }
      if (action === 'INSPECT' && mem.tags.includes('damage')) {
        relevantMemoryBenefit += 8 * mem.confidence;
        break;
      }
    }
  }

  const socialCoordinationBenefit =
    (action === 'COMMUNICATE' ? (traits.sociability - traits.solitude) * 0.15 : 0) + socialBoost;

  const estimatedTravelCost = Math.min(25, distanceMeters * 1.4);
  const repetitionPenalty = Math.min(35, repetitionCount * 14);
  const environmentalDiscomfort =
    zone && !zone.sheltered && weather !== 'clear' ? 24 : 0;

  const total = Number(
    (
      needBenefit +
      preferenceMatch +
      noveltyBenefit +
      relevantMemoryBenefit +
      socialCoordinationBenefit -
      estimatedTravelCost -
      repetitionPenalty -
      environmentalDiscomfort
    ).toFixed(2)
  );

  return {
    needBenefit: Number(needBenefit.toFixed(2)),
    preferenceMatch: Number(preferenceMatch.toFixed(2)),
    noveltyBenefit: Number(noveltyBenefit.toFixed(2)),
    relevantMemoryBenefit: Number(relevantMemoryBenefit.toFixed(2)),
    socialCoordinationBenefit: Number(socialCoordinationBenefit.toFixed(2)),
    estimatedTravelCost: Number(estimatedTravelCost.toFixed(2)),
    interruptionCost: 0,
    repetitionPenalty: Number(repetitionPenalty.toFixed(2)),
    environmentalDiscomfort: Number(environmentalDiscomfort.toFixed(2)),
    total,
  };
}
