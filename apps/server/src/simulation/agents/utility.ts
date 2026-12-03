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

export function isConversationClosing(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('catch you') ||
    lower.includes('talk to you') ||
    lower.includes('see you') ||
    lower.includes('later') ||
    lower.includes('sounds good') ||
    lower.includes('sounds great') ||
    lower.includes('sounds wonderful') ||
    lower.includes('sounds chill') ||
    lower.includes('sounds fun') ||
    lower.includes('sounds lovely') ||
    lower.includes('count me in') ||
    lower.includes("i'm down") ||
    lower.includes("let's do it") ||
    lower.includes("let's do this") ||
    lower.includes("let's dive") ||
    lower.includes('dive into') ||
    lower.includes("let's get into") ||
    lower.includes("let's get started") ||
    lower.includes("let's roll") ||
    lower.includes("let's go") ||
    lower.includes("let's observe") ||
    lower.includes("let's inspect") ||
    lower.includes("let's check") ||
    lower.includes('check it out') ||
    lower.includes('ready to roll') ||
    lower.includes("can't wait") ||
    lower.includes('excited to see') ||
    lower.includes('on my way') ||
    lower.includes('rest up') ||
    lower.includes('take it easy') ||
    lower.includes('enjoy!') ||
    lower.includes("we're good") ||
    lower.includes('all good')
  );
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
    (m) => observation.simTime - m.simTime <= 1800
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
    observation.simTime - lastSentMessage.simTime <= 900 &&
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
    lastSentMessage && observation.simTime - lastSentMessage.simTime <= 900
      ? lastSentMessage.text.toLowerCase()
      : '';
  const freshMsgBlob = [operatorMsgBlob, peerInviteBlob, sentInviteBlob]
    .filter(Boolean)
    .join(' ');
  const allFreshBlob = freshMessages
    .filter((m) => m.senderId !== agent.id)
    .map((m) => m.text.toLowerCase())
    .join(' ');

  // Hangout dwell & active conversation hold: if a conversation partner is right here in the same room
  // and the exchange hasn't wrapped up yet, don't walk away mid-conversation
  const partnerHere = observation.nearbyAgents.some(
    (other) =>
      other.zoneId === agent.zoneId &&
      ((lastSentMessage &&
        other.id === lastSentMessage.recipientId &&
        observation.simTime - lastSentMessage.simTime <= 900) ||
        freshMessages.some((m) => m.senderId === other.id))
  );
  const latestConvoMsg = [...freshMessages]
    .filter(
      (m) =>
        m.senderId !== 'operator' &&
        m.senderId !== 'system' &&
        observation.simTime - m.simTime <= 600
    )
    .sort((a, b) => b.simTime - a.simTime)[0];
  const convoPartnerPresent =
    latestConvoMsg !== undefined &&
    observation.nearbyAgents.some(
      (other) =>
        other.zoneId === agent.zoneId &&
        (other.id === latestConvoMsg.senderId || other.id === latestConvoMsg.recipientId)
    );
  const activeConvoOpen =
    convoPartnerPresent &&
    latestConvoMsg !== undefined &&
    !isConversationClosing(latestConvoMsg.text);

  const floodedZones = new Set(observation.floodedZoneIds ?? []);
  const currentZone = zones.find((z) => z.id === agent.zoneId);
  const isInUnshelteredZone = Boolean(currentZone && !currentZone.sheltered);
  const badWeather = observation.weather === 'storm' || observation.weather === 'rain';
  const dayHour = (((observation.simTime % 86400) + 86400) % 86400) / 3600;
  const isNightTime = dayHour >= 21.5 || dayHour < 6.0;

  // 1. Entity-based candidates from bounded perception (plus home, hazard, or message-referenced entities)
  const perceivedIds = new Set(observation.nearbyEntities.map((e) => e.id));
  const candidateEntities = observation.nearbyEntities.filter((e) => !floodedZones.has(e.zoneId));
  for (const e of allEntities) {
    if (perceivedIds.has(e.id) || floodedZones.has(e.zoneId)) continue;
    const isHome = e.zoneId === profile.homeZoneId;
    const isSharedHighlight =
      e.type === 'tv' ||
      e.type === 'stove' ||
      e.type === 'campfire' ||
      e.type === 'fishing_spot' ||
      ((e.type === 'fountain' ||
        e.type === 'swing' ||
        e.type === 'flowerbed' ||
        e.type === 'beach_umbrella' ||
        e.type === 'tent') &&
        observation.weather === 'clear');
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
      freshMsgBlob.length > 0 && matchesEntityMention(e, freshMsgBlob);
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
      const entityZone = zones.find((z) => z.id === entity.zoneId);
      const zoneOccupants = allAgents.filter(
        (a) => a.id !== agent.id && a.zoneId === entity.zoneId
      ).length;
      const bedroomCrowdedPenalty =
        entityZone?.tags.includes('private') &&
        entity.zoneId !== profile.homeZoneId &&
        zoneOccupants >= 2 &&
        cap !== 'CLEAN_UP' &&
        cap !== 'CLOSE'
          ? -30
          : 0;

      const alreadyVisitedOutingRecently = recentActionKeys.some(
        (k) =>
          k.includes(':garden_') ||
          k.includes(':fishing_') ||
          k.includes(':main_campfire') ||
          k.includes(':beach_umbrella_') ||
          k.includes(':cove_') ||
          k.includes(':river_')
      );
      const gardenOutingBoost =
        observation.weather === 'clear' &&
        floodedZones.size === 0 &&
        (entity.type === 'fountain' ||
          entity.type === 'swing' ||
          entity.type === 'flowerbed' ||
          entity.type === 'bench' ||
          entity.type === 'campfire' ||
          entity.type === 'fishing_spot' ||
          entity.type === 'beach_umbrella') &&
        (cap === 'INSPECT' || cap === 'REST')
          ? isNightTime && entity.type !== 'campfire'
            ? -18
            : alreadyVisitedOutingRecently || agent.zoneId === 'garden'
              ? 4
              : 26
          : 0;
      const isAgentsPersonalBed =
        entity.type === 'bed' &&
        (entity.zoneId === profile.homeZoneId ||
          entity.id.includes(agent.id) ||
          entity.name.toLowerCase().includes(agent.id));
      const nightSleepBoost =
        isNightTime &&
        isAgentsPersonalBed &&
        cap === 'REST' &&
        agent.needs.energy < 88
          ? 48
          : 0;

      const shelterActivityBonus =
        badWeather && entityZone?.sheltered && cap !== 'DISPLACE'
          ? observation.weather === 'storm'
            ? 14
            : 8
          : 0;

      const score = scoreCandidate({
        action: cap,
        tags: entity.tags,
        distanceMeters: entity.distanceMeters,
        profile,
        needs: agent.needs,
        weather: observation.weather,
        zone: entityZone,
        repetitionCount: recentActionKeys.filter((k) => k === key).length,
        socialBoost:
          entityMentionBoost +
          dwellBonus +
          hazardBoost +
          bedroomCrowdedPenalty +
          gardenOutingBoost +
          nightSleepBoost +
          shelterActivityBonus,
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
  const justSpoke = recentActionKeys[recentActionKeys.length - 1]?.startsWith('COMMUNICATE:') ?? false;
  const newestDirectPeerMsg = [...freshMessages]
    .filter(
      (m) =>
        m.senderId !== agent.id &&
        m.senderId !== 'operator' &&
        m.senderId !== 'system' &&
        m.recipientId === agent.id
    )
    .sort((a, b) => b.simTime - a.simTime)[0];
  const primaryReplyTargetId = !justSpoke ? newestDirectPeerMsg?.senderId : undefined;
  const commTargets = new Map<
    string,
    { id: string; displayName: string; x: number; z: number; dist: number; boost: number; isReply: boolean }
  >();
  const getLastSentToSimTime = (otherId: string): number => {
    let latest = lastSentMessage?.recipientId === otherId ? lastSentMessage.simTime : -1;
    for (const m of freshMessages) {
      if (m.senderId === agent.id && m.recipientId === otherId && m.simTime > latest) {
        latest = m.simTime;
      }
    }
    return latest;
  };
  const getPairExchangeCount = (otherId: string): number =>
    freshMessages.filter(
      (m) =>
        (m.senderId === agent.id && m.recipientId === otherId) ||
        (m.senderId === otherId && m.recipientId === agent.id)
    ).length;

  const shouldReplyTo = (otherId: string): boolean => {
    if (primaryReplyTargetId !== otherId) return false;
    if (newestDirectPeerMsg && isConversationClosing(newestDirectPeerMsg.text)) return false;
    if (getPairExchangeCount(otherId) >= 4) return false;
    const alreadyReplied = recentActionKeys.includes(`COMMUNICATE:${otherId}`);
    if (!alreadyReplied) return true;
    const lastSentTo = getLastSentToSimTime(otherId);
    return (
      lastSentTo >= 0 &&
      newestDirectPeerMsg !== undefined &&
      newestDirectPeerMsg.senderId === otherId &&
      newestDirectPeerMsg.simTime > lastSentTo
    );
  };

  for (const other of observation.nearbyAgents.slice(0, 3)) {
    const mentioned = allFreshBlob.includes(other.displayName.toLowerCase());
    const shouldReply = shouldReplyTo(other.id);
    const pairFatigue = getPairExchangeCount(other.id) >= 4 ? -40 : 0;
    commTargets.set(other.id, {
      id: other.id,
      displayName: other.displayName,
      x: other.x,
      z: other.z,
      dist: other.distanceMeters,
      boost: (mentioned ? 48 : 0) + (shouldReply ? 85 : 10) + pairFatigue,
      isReply: shouldReply,
    });
  }
  for (const other of allAgents) {
    if (other.id === agent.id || commTargets.has(other.id)) continue;
    const mentioned =
      allFreshBlob.includes(other.displayName.toLowerCase()) ||
      allFreshBlob.includes('everyone');
    const shouldReply = shouldReplyTo(other.id);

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
          (shouldReply ? 85 : 0) +
          (wantsToVisit ? 14 : 0) -
          (isPrivateCrowded ? 25 : 0),
        isReply: shouldReply,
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
    const effectiveTurnTakingPenalty = other.isReply ? 0 : turnTakingPenalty;
    const score = scoreCandidate({
      action: 'COMMUNICATE',
      tags: ['social'],
      distanceMeters: other.dist,
      profile,
      needs: agent.needs,
      weather: observation.weather,
      zone: undefined,
      repetitionCount: recentActionKeys.filter((k) => k === key).length,
      socialBoost: other.boost + disasterTalkBoost + effectiveTurnTakingPenalty,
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
    if (zone.id === agent.zoneId || floodedZones.has(zone.id) || zone.tags.includes('water')) continue;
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
    const leaveMidConvoPenalty =
      activeConvoOpen && !zoneMentioned && floodedZones.size === 0 && !(badWeather && isInUnshelteredZone)
        ? -38
        : 0;
    const stormShelterBoost =
      badWeather && isInUnshelteredZone && zone.sheltered
        ? observation.weather === 'storm'
          ? 64
          : 34
        : 0;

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
        (isPrivateCrowded ? 28 : 0) +
        leaveMidConvoPenalty +
        stormShelterBoost,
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

  const waitScore = scoreCandidate({
    action: 'WAIT',
    tags: ['quiet'],
    distanceMeters: 0,
    profile,
    needs: agent.needs,
    weather: observation.weather,
    zone: zones.find((z) => z.id === agent.zoneId),
    repetitionCount: recentActionKeys.filter((k) => k === 'WAIT').length,
    socialBoost: (partnerHere ? 14 : 0) + (activeConvoOpen ? 12 : 0) + (badWeather && isInUnshelteredZone ? -30 : 0),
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

function normalizeMentionText(text: string): string {
  return text.toLowerCase().replace(/['’]/g, '');
}

function matchesEntityMention(
  entity: { name: string; type: string },
  msgBlob: string
): boolean {
  const normBlob = normalizeMentionText(msgBlob);
  const normName = normalizeMentionText(entity.name);
  const normType = entity.type.toLowerCase();
  if (normBlob.includes(normType) || normBlob.includes(normName)) {
    return true;
  }
  const tokens = normName
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 4 && tok !== 'camp' && tok !== 'trip' && tok !== 'window');
  if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`, 'i').test(normBlob))) {
    return true;
  }
  if ((normBlob.includes('watch') || normBlob.includes('tv')) && normType === 'tv') return true;
  if (
    (normBlob.includes('eat') ||
      normBlob.includes('food') ||
      normBlob.includes('smores') ||
      normBlob.includes('skewer')) &&
    (normType === 'table' || normType === 'fridge' || normType === 'snack')
  ) {
    return true;
  }
  if ((normBlob.includes('cook') || normBlob.includes('grill')) && normType === 'stove') return true;
  if ((normBlob.includes('plushie') || normBlob.includes('bunny')) && normType === 'plushie') return true;
  return false;
}

function computeEntityInstructionBoost(
  entityType: string,
  entityName: string,
  cap: ActionType,
  msgBlob: string
): number {
  if (!msgBlob) return 0;
  const normBlob = normalizeMentionText(msgBlob);
  // Relay instructions ("tell X to ..." / "ask X to ...") prioritize talking to X rather than doing the object task first.
  if (/\b(?:tell|ask)\s+[a-z]+\s+to\b/.test(normBlob)) return 0;
  if ((normBlob.includes('tv') || normBlob.includes('watch')) && entityType === 'tv' && (cap === 'OBSERVE' || cap === 'INSPECT')) {
    return 52;
  }
  if ((normBlob.includes('sofa') || normBlob.includes('couch') || normBlob.includes('rest')) && (entityType === 'sofa' || entityType === 'bed') && cap === 'REST') {
    return 44;
  }
  if (
    (normBlob.includes('cook') ||
      normBlob.includes('grill') ||
      normBlob.includes('eat') ||
      normBlob.includes('food') ||
      normBlob.includes('smores') ||
      normBlob.includes('skewer')) &&
    (entityType === 'stove' || entityType === 'table' || entityType === 'fridge' || entityType === 'snack')
  ) {
    return 48;
  }
  if (normBlob.includes('paint') && entityType === 'easel') return 48;
  if (normBlob.includes('cctv') && entityType === 'cctv_desk') return 48;
  if (normBlob.includes('clean') && cap === 'CLEAN_UP') return 50;
  if (matchesEntityMention({ name: entityName, type: entityType }, normBlob)) return 44;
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
    zone && !zone.sheltered && weather !== 'clear' && action !== 'CLOSE'
      ? weather === 'storm'
        ? 58
        : 34
      : 0;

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
