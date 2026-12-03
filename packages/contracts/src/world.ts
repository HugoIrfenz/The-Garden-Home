import { z } from 'zod';
import type { ActionType } from './action.js';

export const ZoneBoundsSchema = z.object({
  minX: z.number().finite(),
  minZ: z.number().finite(),
  maxX: z.number().finite(),
  maxZ: z.number().finite(),
});
export type ZoneBounds = z.infer<typeof ZoneBoundsSchema>;

export const ZoneDefinitionSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
  bounds: ZoneBoundsSchema,
  tags: z.array(z.string()),
  indoor: z.boolean(),
  sheltered: z.boolean(),
  comfort: z.number().min(0).max(100),
  noise: z.number().min(0).max(100),
  novelty: z.number().min(0).max(100),
  color: z.string().optional(),
});
export type ZoneDefinition = z.infer<typeof ZoneDefinitionSchema>;

export const WallDefinitionSchema = z.object({
  id: z.string().min(1).max(64),
  x1: z.number().finite(),
  z1: z.number().finite(),
  x2: z.number().finite(),
  z2: z.number().finite(),
  thickness: z.number().positive().max(2),
  height: z.number().positive().max(6).default(2.4),
});
export type WallDefinition = z.infer<typeof WallDefinitionSchema>;

export const TransformSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
  yaw: z.number().finite(),
  scale: z.number().positive().max(10),
});
export type Transform = z.infer<typeof TransformSchema>;

export const FootprintSchema = z.object({
  width: z.number().positive().max(20),
  depth: z.number().positive().max(20),
  blocksNavigation: z.boolean(),
});
export type Footprint = z.infer<typeof FootprintSchema>;

export type PrimitiveScalar = string | number | boolean;

export interface EntityDefinition {
  id: string;
  assetId: string;
  name: string;
  type: string;
  zoneId: string;
  transform: Transform;
  footprint: Footprint;
  tags: string[];
  capabilities: ActionType[];
  properties: Record<string, PrimitiveScalar>;
  initialState: Record<string, PrimitiveScalar>;
  interactionPoints?: Array<{ dx: number; dz: number }>;
}

export interface EntityRuntimeState {
  id: string;
  assetId: string;
  name: string;
  type: string;
  zoneId: string;
  transform: Transform;
  footprint: Footprint;
  tags: string[];
  capabilities: ActionType[];
  properties: Record<string, PrimitiveScalar>;
  state: Record<string, PrimitiveScalar>;
  interactionPoints?: Array<{ dx: number; dz: number }>;
  reservedByAgentId?: string | null;
}

export type WorldTheme = 'house' | 'camping' | 'beach' | 'fishing';

export interface WorldConfig {
  id: string;
  schemaVersion: 1;
  configVersion: number;
  name: string;
  theme?: WorldTheme;
  subtitle?: string;
  tripContext?: string;
  bounds: {
    width: number;
    depth: number;
    cellSize: number;
  };
  zones: ZoneDefinition[];
  walls: WallDefinition[];
  entities: EntityDefinition[];
  safeZoneIds: string[];
  clock: {
    startSimSeconds: number;
    simSecondsPerRealSecond: number;
  };
  rulesetId: string;
}

export type RuntimeStatus = 'STOPPED' | 'RUNNING' | 'PAUSED' | 'RESETTING' | 'ERROR';
