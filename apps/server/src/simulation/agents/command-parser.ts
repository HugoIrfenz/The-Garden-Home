import type { AgentRuntimeState, WorldConfig } from '@garden-house/contracts';

type ZoneDef = WorldConfig['zones'][number];

export type ParsedOperatorCommand =
  | {
      kind: 'MOVE_TO_ZONE';
      zoneId: string;
      zoneName: string;
    }
  | {
      kind: 'INTERACT_AGENT';
      action: 'HUG' | 'SCOLD' | 'GREET';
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
    const topic = trimmed.replace(/^(scold|reprimand|tell off|lecture)\s*/i, '').trim() || trimmed;
    return {
      kind: 'INTERACT_AGENT',
      action: 'SCOLD',
      targetAgentId: target?.id ?? null,
      targetName: target?.displayName ?? null,
      topic,
    };
  }

  // 2. Zone navigation commands ("go to the living room", "walk to kitchen", etc.)
  if (/\b(go|walk|head|move|run|come)\s+(to|into|inside)\b/i.test(lower)) {
    const zone = findMentionedZone(lower, zones);
    if (zone) {
      return {
        kind: 'MOVE_TO_ZONE',
        zoneId: zone.id,
        zoneName: zone.name,
      };
    }
  }

  // 3. "See <agent>" / "visit <agent>" / "find <agent>"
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
