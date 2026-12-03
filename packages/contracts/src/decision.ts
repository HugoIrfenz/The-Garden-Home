import { z } from 'zod';
import type { ActionType } from './action.js';
import type { AgentNeeds, AgentProfile, ProviderKind } from './agent.js';
import type { AgentBelief, RetrievedMemoryContext } from './memory.js';

export interface ScoreComponents {
  needBenefit: number;
  preferenceMatch: number;
  noveltyBenefit: number;
  relevantMemoryBenefit: number;
  socialCoordinationBenefit: number;
  estimatedTravelCost: number;
  interruptionCost: number;
  repetitionPenalty: number;
  environmentalDiscomfort: number;
  total: number;
}

export interface CandidateAction {
  candidateId: string;
  action: ActionType;
  targetType: 'POINT' | 'ZONE' | 'ENTITY' | 'AGENT' | 'NONE';
  targetId?: string;
  targetName?: string;
  targetPoint?: { x: number; z: number };
  estimatedDistanceMeters: number;
  score: ScoreComponents;
  summary: string;
}

export interface PerceivedEntity {
  id: string;
  name: string;
  type: string;
  zoneId: string;
  x: number;
  z: number;
  tags: string[];
  capabilities: ActionType[];
  state: Record<string, string | number | boolean>;
  distanceMeters: number;
}

export interface PerceivedAgent {
  id: string;
  displayName: string;
  zoneId: string | null;
  x: number;
  z: number;
  distanceMeters: number;
  taskState: string;
}

export interface AgentMessageRecord {
  id: string;
  runId: string;
  senderId: string;
  senderName: string;
  recipientId: string;
  text: string;
  simTime: number;
  createdAt: string;
}

export interface AgentObservation {
  simTime: number;
  zoneId: string | null;
  weather: 'clear' | 'rain' | 'storm';
  floodedZoneIds?: string[];
  worldContext?: {
    worldId: string;
    worldName: string;
    theme: string;
    tripContext?: string;
    sharedZoneIds: string[];
  };
  nearbyEntities: PerceivedEntity[];
  nearbyAgents: PerceivedAgent[];
  recentMessages: AgentMessageRecord[];
  houseRoster?: Array<{
    id: string;
    displayName: string;
    zoneId: string | null;
    activity: string;
  }>;
  untidyItems?: Array<{
    id: string;
    name: string;
    zoneId: string;
  }>;
  lastSentText?: string | null;
  relevantMemories?: RetrievedMemoryContext[];
  relevantBeliefs?: Array<
    Pick<
      AgentBelief,
      | 'id'
      | 'associationKey'
      | 'subjectTag'
      | 'suggestedAction'
      | 'confidence'
      | 'status'
      | 'supportingMemoryIds'
      | 'contradictingMemoryIds'
    >
  >;
}

export interface DecisionInput {
  runId: string;
  decisionId: string;
  agentId: string;
  snapshotRevision: number;
  taskGeneration: number;
  simTime: number;
  profile: AgentProfile;
  needs: AgentNeeds;
  observation: AgentObservation;
  candidateActions: CandidateAction[];
}

export const DecisionProposalSchema = z.object({
  candidateId: z.string().min(1).max(128),
  rationale: z.string().min(1).max(240),
  dialogue: z.string().max(160).nullable(),
  referencedMemoryIds: z.array(z.string().max(64)).max(12),
});
export type DecisionProposal = z.infer<typeof DecisionProposalSchema>;

export interface DecisionRecord {
  id: string;
  runId: string;
  agentId: string;
  trigger: string;
  providerRequested: ProviderKind | 'auto';
  providerActual: ProviderKind;
  model: string;
  status: 'ACCEPTED' | 'REJECTED' | 'FALLBACK';
  selectedCandidateId: string;
  action: ActionType;
  targetId?: string;
  rationale: string;
  dialogue: string | null;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  fallbackReason?: string;
  rejectionReason?: string;
  referencedMemoryIds?: string[];
  candidates: CandidateAction[];
  simTime: number;
  createdAt: string;
}

export interface BudgetStatus {
  paidAiEnabled: boolean;
  provider: string;
  model: string;
  callsThisRun: number;
  maxCallsPerRun: number;
  spentRunMicroUsd: number;
  runBudgetMicroUsd: number;
  spentTotalMicroUsd: number;
  totalBudgetMicroUsd: number;
  circuitOpen: boolean;
}
