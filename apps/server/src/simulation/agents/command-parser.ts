import type { AgentRuntimeState, WorldConfig } from '@garden-house/contracts';

type ZoneDef = WorldConfig['zones'][number];

export type ParsedOperatorCommand =
  | {
      kind: 'MOVE_TO_ZONE';
      zoneId: string;
      zoneName: string;
      preferRest?: boolean;
    }
  | {
      kind: 'INTERACT_AGENT';
      action: 'HUG' | 'SCOLD' | 'GREET' | 'GIVE';
      targetAgentId: string | null;
      targetName: string | null;
      topic: string;
    };

function normalize(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function findMentionedAgent(
  lowerText: string,
  agents: AgentRuntimeState[],
  selfAgentId: string
): AgentRuntimeState | undefined {
  for (const agent of agents) {
    if (agent.id === selfAgentId) continue;
    const idNorm = normalize(agent.id);
    const nameNorm = normalize(agent.displayName);
    const pattern = new RegExp(`\\b(${idNorm}|${nameNorm})\\b`, 'i');
    if (pattern.test(lowerText)) {
      return agent;
    }
  }
  return undefined;
}

function findMentionedZone(lowerText: string, zones: ZoneDef[]): ZoneDef | undefined {
  // Sort longest name first so "living room" matches before "room"
  const sorted = [...zones].sort((a, b) => b.name.length - a.name.length);
  for (const zone of sorted) {
    const idNorm = normalize(zone.id);
    const nameNorm = normalize(zone.name);
    if (lowerText.includes(nameNorm) || lowerText.includes(idNorm)) {
      return zone;
    }
  }
  return undefined;
}

/**
 * Parses natural-language operator commands such as:
 * - "go to the living room"
 * - "See nixia and hug her"
 * - "Scold bla bla bla"
 */
export function parseOperatorCommand(
  text: string,
  zones: ZoneDef[],
  agents: AgentRuntimeState[],
  selfAgentId: string
): ParsedOperatorCommand | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const lower = normalize(trimmed);

  // 1. Hug / Scold / Greet commands
  if (/\b(hug|embrace|cuddle)\b/i.test(lower)) {
    const target = findMentionedAgent(lower, agents, selfAgentId);
    return {
      kind: 'INTERACT_AGENT',
      action: 'HUG',
      targetAgentId: target?.id ?? null,
      targetName: target?.displayName ?? null,
      topic: trimmed,
    };
  }

  if (/\b(scold|reprimand|tell off|lecture)\b/i.test(lower)) {
    const target = findMentionedAgent(lower, agents, selfAgentId);
    let topic = trimmed
      .replace(/^(?:go\s+(?:and\s+)?|see\s+\w+\s+and\s+)?(scold|reprimand|tell off|lecture)\s*/i, '')
      .trim();
    if (target) {
      const nameRe = new RegExp(`^(?:${target.id}|${target.displayName}|her|him|them)\\b\\s*(?:for|about)?\\s*`, 'i');
      topic = topic.replace(nameRe, '').trim();
    }
    if (!topic) {
      topic = target
        ? `behave yourself—Hugo told me to keep you in line`
        : `everyone needs to behave around here`;
    }
    return {
      kind: 'INTERACT_AGENT',
      action: 'SCOLD',
      targetAgentId: target?.id ?? null,
      targetName: target?.displayName ?? null,
      topic,
    };
  }

  // 2. Give / bring item commands ("take pastries and give it to nixia", "bring water to angela")
  if (/\b(give|bring|hand|deliver|share)\b/i.test(lower)) {
    const target = findMentionedAgent(lower, agents, selfAgentId);
    if (target) {
      let item = 'something nice';
      const takeMatch = trimmed.match(
        /\b(?:take|grab|pick\s+up|bring|give|hand|deliver)\s+(?:some\s+)?(.+?)(?:\s+(?:and\s+(?:give|bring|hand|deliver)\s+(?:it|them|this|that)?\s*to|to|for)\s+\w+|\s*[?!.]*$)/i
      );
      if (takeMatch && takeMatch[1]) {
        const cleaned = takeMatch[1]
          .replace(new RegExp(`^(?:${target.id}|${target.displayName})\\s+(?:some\\s+)?`, 'i'), '')
          .replace(/\b(?:it|them|this|that)\b/gi, '')
          .trim();
        if (cleaned.length > 0 && cleaned.toLowerCase() !== target.displayName.toLowerCase()) {
          item = cleaned;
        }
      }
      return {
        kind: 'INTERACT_AGENT',
        action: 'GIVE',
        targetAgentId: target.id,
        targetName: target.displayName,
        topic: item,
      };
    }
  }

  // 3. Zone navigation commands ("go to the living room", "sit at the garden", etc.)
  if (/\b(go|walk|head|move|run|come|sit|relax|rest|stay|hang out|chill)\s+(to|into|inside|at|in)\b/i.test(lower)) {
    const zone = findMentionedZone(lower, zones);
    if (zone) {
      const preferRest = /\b(sit|relax|rest)\b/i.test(lower);
      return preferRest
        ? {
            kind: 'MOVE_TO_ZONE',
            zoneId: zone.id,
            zoneName: zone.name,
            preferRest: true,
          }
        : {
            kind: 'MOVE_TO_ZONE',
            zoneId: zone.id,
            zoneName: zone.name,
          };
    }
  }

  // 4. "See <agent>" / "visit <agent>" / "find <agent>"
  if (/\b(see|visit|find|check on|talk to|greet)\b/i.test(lower)) {
    const target = findMentionedAgent(lower, agents, selfAgentId);
    if (target) {
      return {
        kind: 'INTERACT_AGENT',
        action: 'GREET',
        targetAgentId: target.id,
        targetName: target.displayName,
        topic: trimmed,
      };
    }
  }

  return null;
}
