import type { ActionType, AgentTaskSummary, PathPoint } from './action.js';

export type ProviderKind = 'local' | 'openai' | 'fixture';
export type AgentDecisionMode = 'auto' | 'local' | 'openai' | 'paused' | 'fixture';

export interface AgentTraits {
  orderliness: number;
  caution: number;
  curiosity: number;
  solitude: number;
  responsibility: number;
  playfulness: number;
  sociability: number;
  creativity: number;
  securityAwareness: number;
}

export interface AgentNeeds {
  energy: number;
  social: number;
  stimulation: number;
  comfort: number;
}

export interface AgentProfile {
  id: string;
  displayName: string;
  fullName: string;
  spriteAssetId: string;
  accentColor: string;
  homeZoneId: string;
  profileVersion: number;
  identity: string;
  traits: AgentTraits;
  preferences: {
    preferredTags: string[];
    avoidTags: string[];
    noveltyWeight: number;
    preventiveWeight: number;
  };
  perception: {
    radiusMeters: number;
    hearingRadiusMeters: number;
    maxNearbyEntities: number;
  };
  movement: {
    speedMetersPerSecond: number;
    radiusMeters: number;
  };
  decision: {
    mode: AgentDecisionMode;
    idleIntervalSeconds: number;
    minIntervalSeconds: number;
    maxContextMemories: number;
  };
  initialNeeds: AgentNeeds;
  spawn: PathPoint;
}

export interface AgentRuntimeState {
  id: string;
  displayName: string;
  accentColor: string;
  spriteAssetId: string;
  homeZoneId: string;
  x: number;
  z: number;
  facing: number;
  zoneId: string | null;
  needs: AgentNeeds;
  providerMode: AgentDecisionMode;
  activeTask: AgentTaskSummary | null;
  speechBubble: string | null;
  lastDecision?: {
    action: ActionType;
    providerActual: ProviderKind;
    rationale: string;
    simTime: number;
  } | null;
}
