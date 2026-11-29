import { z } from 'zod';
import { ActionTypeSchema, type ActionType } from './action.js';

export type MemoryKind = 'EPISODIC' | 'SOCIAL' | 'PROCEDURAL';
export type MemorySourceType =
  | 'OBSERVATION'
  | 'ACTION_RESULT'
  | 'MESSAGE'
  | 'OPERATOR'
  | 'FIXTURE';
export type BeliefStatus = 'TENTATIVE' | 'SUPPORTED' | 'CONTESTED' | 'ARCHIVED';

export interface AgentMemory {
  id: string;
  runId: string;
  ownerAgentId: string;
  kind: MemoryKind;
  sourceType: MemorySourceType;
  sourceEventId?: string | null;
  sourceAgentId?: string | null;
  entityIds: string[];
  tags: string[];
  summary: string;
  facts: Record<string, unknown>;
  importance: number;
  confidence: number;
  simTime: number;
  createdAt: string;
  archived: boolean;
}

export interface RetrievedMemoryContext {
  id: string;
  kind: MemoryKind;
  sourceType: MemorySourceType;
  sourceAgentId?: string | null;
  entityIds: string[];
  tags: string[];
  summary: string;
  importance: number;
  confidence: number;
  retrievalScore: number;
  simTime: number;
}

export interface AgentBelief {
  id: string;
  runId: string;
  ownerAgentId: string;
  associationKey: string;
  subjectTag: string;
  contextTags: string[];
  outcomeType: string;
  suggestedAction?: ActionType;
  supportingMemoryIds: string[];
  contradictingMemoryIds: string[];
  confidence: number;
  status: BeliefStatus;
  lastUpdatedSimTime: number;
}

export const CreateMemoryRequestSchema = z.object({
  kind: z.enum(['EPISODIC', 'SOCIAL', 'PROCEDURAL']).default('EPISODIC'),
  sourceType: z.enum(['OPERATOR', 'FIXTURE']).default('OPERATOR'),
  entityIds: z.array(z.string().min(1).max(64)).max(12).default([]),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  summary: z.string().min(1).max(320),
  facts: z.record(z.unknown()).default({}),
  importance: z.number().min(0).max(1).default(0.75),
  confidence: z.number().min(0).max(1).default(0.9),
});
export type CreateMemoryRequest = z.infer<typeof CreateMemoryRequestSchema>;

export const PatchMemoryRequestSchema = z.object({
  archived: z.boolean(),
});
export type PatchMemoryRequest = z.infer<typeof PatchMemoryRequestSchema>;

export const RunScenarioRequestSchema = z.object({
  scenarioId: z.enum([
    'storm_learning_v1',
    'storm_counterfactual_v1',
    'social_sharing_v1',
  ]),
  providerMode: z.enum(['local', 'fixture']).default('local'),
  seed: z.number().int().positive().default(42),
  targetAgentId: z.string().min(1).max(64).default('vivianne'),
});
export type RunScenarioRequest = z.infer<typeof RunScenarioRequestSchema>;

export interface RunMetrics {
  runId: string;
  simTime: number;
  status: string;
  decisionsProposed: number;
  tasksCompleted: number;
  tasksFailed: number;
  rejectionRate: number | null;
  navigationAttempts: number;
  navigationSuccessRate: number | null;
  replans: number;
  distanceTraveledMeters: number;
  safetyRelocations: number;
  discoveries: number;
  cleanupsCompleted: number;
  preventiveActionsCompleted: number;
  windowDamageIncidents: number;
  ruleEffectsSkipped: number;
  relevantMemoryRetrievals: number;
  decisionLatencyMs: {
    count: number;
    p50: number | null;
    p95: number | null;
  };
  apiUsage: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    actualMicroUsd: number;
    fallbacks: number;
  };
  zoneDwellSeconds: Record<string, Record<string, number>>;
}

export interface RunExportBundle {
  schemaVersion: 1;
  exportedAt: string;
  run: {
    id: string;
    worldId: string;
    seed: number;
    status: string;
    simTime: number;
    weather: 'clear' | 'rain' | 'storm';
    floodedZoneIds: string[];
  };
  metrics: RunMetrics;
  events: Array<Record<string, unknown>>;
  decisions: Array<Record<string, unknown>>;
  memories: AgentMemory[];
  beliefs: AgentBelief[];
  messages: Array<Record<string, unknown>>;
  trajectories: Record<string, Array<Record<string, unknown>>>;
}

export const CreateBeliefActionSchema = ActionTypeSchema;
