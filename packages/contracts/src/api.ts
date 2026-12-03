import { z } from 'zod';
import { ActionTypeSchema } from './action.js';
import type { AgentRuntimeState } from './agent.js';
import type { AgentMessageRecord, DecisionRecord } from './decision.js';
import type { WorldEvent } from './event.js';
import type { EntityRuntimeState, RuntimeStatus, WorldConfig } from './world.js';

export const PatchAgentProfileSchema = z.object({
  expectedProfileVersion: z.number().int().positive(),
  identity: z.string().min(1).max(300).optional(),
  traits: z
    .object({
      orderliness: z.number().min(0).max(100),
      caution: z.number().min(0).max(100),
      curiosity: z.number().min(0).max(100),
      solitude: z.number().min(0).max(100),
      responsibility: z.number().min(0).max(100),
      playfulness: z.number().min(0).max(100),
      sociability: z.number().min(0).max(100),
      creativity: z.number().min(0).max(100),
      securityAwareness: z.number().min(0).max(100),
    })
    .partial()
    .optional(),
  decision: z
    .object({
      mode: z.enum(['auto', 'local', 'openai', 'paused', 'fixture']).optional(),
      idleIntervalSeconds: z.number().min(5).max(300).optional(),
      minIntervalSeconds: z.number().min(3).max(120).optional(),
    })
    .optional(),
});
export type PatchAgentProfileRequest = z.infer<typeof PatchAgentProfileSchema>;

export const SendAgentMessageSchema = z.object({
  text: z.string().min(1).max(200),
  senderName: z.string().min(1).max(40).default('Hugo'),
});
export type SendAgentMessageRequest = z.infer<typeof SendAgentMessageSchema>;

export const MoveAgentRequestSchema = z.object({
  target: z.object({
    x: z.number().finite().min(0).max(100),
    z: z.number().finite().min(0).max(100),
  }),
  mode: z.enum(['walk', 'relocate']).default('walk'),
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type MoveAgentRequest = z.infer<typeof MoveAgentRequestSchema>;

export const RunControlRequestSchema = z.object({
  action: z.enum(['START', 'PAUSE', 'RESUME', 'STEP', 'SET_SPEED', 'RESET']),
  speedMultiplier: z.number().min(0.25).max(10).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type RunControlRequest = z.infer<typeof RunControlRequestSchema>;

export const CreateEntityRequestSchema = z.object({
  expectedConfigVersion: z.number().int().nonnegative(),
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  assetId: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  type: z.string().min(1).max(40),
  zoneId: z.string().min(1).max(64),
  transform: z.object({
    x: z.number().finite(),
    y: z.number().finite().default(0),
    z: z.number().finite(),
    yaw: z.number().finite().default(0),
    scale: z.number().positive().max(10).default(1),
  }),
  footprint: z.object({
    width: z.number().positive().max(20),
    depth: z.number().positive().max(20),
    blocksNavigation: z.boolean(),
  }),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  capabilities: z.array(ActionTypeSchema).max(10).default(['INSPECT', 'OBSERVE']),
  properties: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  initialState: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
});
export type CreateEntityRequest = z.infer<typeof CreateEntityRequestSchema>;

export interface WorldPresetSummary {
  id: string;
  name: string;
  subtitle?: string;
  theme?: string;
  isMain?: boolean;
  active?: boolean;
  configVersion: number;
  bounds: WorldConfig['bounds'];
}

export interface WorldSnapshot {
  runId: string;
  worldId: string;
  configVersion: number;
  worldRevision: number;
  navVersion: number;
  simTime: number;
  speedMultiplier: number;
  status: RuntimeStatus;
  weather: 'clear' | 'rain' | 'storm';
  floodedZoneIds: string[];
  config: WorldConfig;
  entities: EntityRuntimeState[];
  agents: AgentRuntimeState[];
}

export type RealtimeMessage =
  | {
      type: 'world.snapshot';
      serverVersion: string;
      protocolVersion: 1;
      sequence: number;
      payload: WorldSnapshot;
    }
  | {
      type: 'world.delta';
      runId: string;
      sequence: number;
      worldRevision: number;
      navVersion: number;
      simTime: number;
      status: RuntimeStatus;
      speedMultiplier: number;
      weather?: 'clear' | 'rain' | 'storm';
      floodedZoneIds?: string[];
      payload: {
        agents: AgentRuntimeState[];
        entities?: EntityRuntimeState[];
      };
    }
  | {
      type: 'world.event';
      runId: string;
      sequence: number;
      payload: WorldEvent;
    }
  | {
      type: 'run.changed';
      runId: string;
      sequence: number;
      payload: {
        status: RuntimeStatus;
        speedMultiplier: number;
        simTime: number;
      };
    }
  | {
      type: 'command.result';
      runId: string;
      sequence: number;
      payload: {
        commandId: string;
        status: 'COMPLETED' | 'FAILED' | 'REJECTED';
        error?: string;
      };
    }
  | {
      type: 'agent.decision';
      runId: string;
      sequence: number;
      payload: DecisionRecord;
    }
  | {
      type: 'agent.message';
      runId: string;
      sequence: number;
      payload: AgentMessageRecord;
    };
