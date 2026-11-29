import type {
  AgentNeeds,
  AgentProfile,
  AgentRuntimeState,
  ZoneDefinition,
} from '@garden-house/contracts';

export function clampNeed(val: number): number {
  return Math.max(0, Math.min(100, Number(val.toFixed(2))));
}

export function updateAgentNeeds(
  agent: AgentRuntimeState,
  profile: AgentProfile,
  zone: ZoneDefinition | undefined,
  weather: 'clear' | 'rain' | 'storm',
  simDtSeconds: number,
  nearbyAgentCount: number,
  floodedZoneIds: ReadonlySet<string> = new Set()
): void {
  const isMoving = agent.activeTask?.state === 'MOVING';
  const energyDecay = (isMoving ? 0.0022 : 0.001) * simDtSeconds;
  const socialDelta =
    nearbyAgentCount > 0 ? 0.012 * simDtSeconds : -0.002 * simDtSeconds;
  const stimulationDecay = 0.0025 * simDtSeconds;

  let targetComfort = zone ? zone.comfort : 55;
  if (zone && !zone.sheltered && weather !== 'clear') {
    targetComfort = Math.max(15, targetComfort - (weather === 'storm' ? 40 : 25));
  } else if (weather === 'storm') {
    targetComfort = Math.max(25, targetComfort - 14);
  }
  if (floodedZoneIds.size > 0) {
    const inFlooded = zone ? floodedZoneIds.has(zone.id) : false;
    targetComfort = Math.max(10, targetComfort - (inFlooded ? 48 : 28));
  }
  // Huddling together indoors during a storm or flood calms nerves
  if (zone?.sheltered && !floodedZoneIds.has(zone.id) && (weather === 'storm' || floodedZoneIds.size > 0) && nearbyAgentCount >= 1) {
    targetComfort = Math.min(82, targetComfort + Math.min(24, nearbyAgentCount * 10));
  }
  if (zone && profile.traits.solitude >= 75 && zone.noise > 35 && nearbyAgentCount > 1) {
    targetComfort = Math.max(25, targetComfort - 15);
  }

  const comfortStep = (targetComfort - agent.needs.comfort) * Math.min(1, 0.01 * simDtSeconds);

  agent.needs = {
    energy: clampNeed(agent.needs.energy - energyDecay),
    social: clampNeed(agent.needs.social + socialDelta),
    stimulation: clampNeed(agent.needs.stimulation - stimulationDecay),
    comfort: clampNeed(agent.needs.comfort + comfortStep),
  };
}

export function applyNeedDelta(
  needs: AgentNeeds,
  delta: Partial<AgentNeeds>
): AgentNeeds {
  return {
    energy: clampNeed(needs.energy + (delta.energy ?? 0)),
    social: clampNeed(needs.social + (delta.social ?? 0)),
    stimulation: clampNeed(needs.stimulation + (delta.stimulation ?? 0)),
    comfort: clampNeed(needs.comfort + (delta.comfort ?? 0)),
  };
}
