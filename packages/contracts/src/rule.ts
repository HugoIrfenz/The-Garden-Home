import { z } from 'zod';
import { ActionTypeSchema } from './action.js';

export const RuleFieldSchema = z.enum([
  'world.weather',
  'entity.state.open',
  'entity.state.condition',
  'entity.state.displaced',
  'entity.properties.weatherExposure',
  'zone.indoor',
]);
export type RuleField = z.infer<typeof RuleFieldSchema>;

export const RuleOpSchema = z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'includes']);
export type RuleOp = z.infer<typeof RuleOpSchema>;

export const RuleConditionSchema = z.object({
  field: RuleFieldSchema,
  op: RuleOpSchema,
  value: z.union([z.string(), z.number(), z.boolean()]),
});
export type RuleCondition = z.infer<typeof RuleConditionSchema>;

export const RuleEffectSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('DAMAGE_OBJECT'),
    amount: z.number().min(1).max(100),
  }),
  z.object({
    type: z.literal('SET_OBJECT_STATE'),
    field: z.enum(['open', 'displaced', 'dirty', 'active']),
    value: z.union([z.string(), z.number(), z.boolean()]),
  }),
  z.object({
    type: z.literal('MARK_ZONE_BLOCKED'),
    zoneId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('CLEAR_ZONE_BLOCKED'),
    zoneId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('EMIT_NOTIFICATION'),
    message: z.string().min(1).max(200),
  }),
]);
export type RuleEffect = z.infer<typeof RuleEffectSchema>;

export const EventRuleSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  version: z.number().int().positive().default(1),
  enabled: z.boolean().default(true),
  name: z.string().min(1).max(120).optional(),
  trigger: z.object({
    eventType: z.enum(['WEATHER_CHANGED', 'FLOOD_ZONE', 'CLEAR_FLOOD']),
    filters: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
  }),
  targetSelector: z.object({
    entityTagsAll: z.array(z.string().min(1).max(40)).max(10).default([]),
  }),
  conditions: z.array(RuleConditionSchema).max(10).default([]),
  delaySimMinutes: z.number().min(0).max(1440).default(0),
  cooldownSimMinutes: z.number().min(0).max(1440).default(0),
  probability: z.number().min(0).max(1).default(1),
  effects: z.array(RuleEffectSchema).min(1).max(5),
});
export type EventRule = z.infer<typeof EventRuleSchema>;

export const PatchEntityRequestSchema = z.object({
  expectedConfigVersion: z.number().int().nonnegative(),
  name: z.string().min(1).max(80).optional(),
  zoneId: z.string().min(1).max(64).optional(),
  transform: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
      z: z.number().finite(),
      yaw: z.number().finite(),
      scale: z.number().positive().max(10),
    })
    .partial()
    .optional(),
  footprint: z
    .object({
      width: z.number().positive().max(20),
      depth: z.number().positive().max(20),
      blocksNavigation: z.boolean(),
    })
    .partial()
    .optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  capabilities: z.array(ActionTypeSchema).max(10).optional(),
  state: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type PatchEntityRequest = z.infer<typeof PatchEntityRequestSchema>;

export const TriggerWorldEventSchema = z.object({
  type: z.enum(['WEATHER_CHANGED', 'FLOOD_ZONE', 'CLEAR_FLOOD']),
  payload: z.object({
    weather: z.enum(['clear', 'rain', 'storm']).optional(),
    zoneIds: z.array(z.string().min(1).max(64)).max(10).optional(),
  }),
  idempotencyKey: z.string().min(1).max(128).optional(),
});
export type TriggerWorldEventRequest = z.infer<typeof TriggerWorldEventSchema>;

export interface AssetRecord {
  id: string;
  name: string;
  storageKey: string;
  format: 'primitive' | 'glb';
  checksum: string;
  license: string;
  sizeBytes: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ScheduledEffectRecord {
  id: string;
  runId: string;
  ruleId: string;
  targetId: string;
  dueSimTime: number;
  status: 'PENDING' | 'APPLIED' | 'SKIPPED' | 'CANCELLED';
  dedupKey: string;
  payload: Record<string, unknown>;
}
