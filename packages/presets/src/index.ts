import { GARDEN_HOME_V1 } from './garden-home.js';
import { CAMPING_TRIP_V1 } from './trip-camping.js';
import { BEACH_TRIP_V1 } from './trip-beach.js';
import { RIVER_FISHING_TRIP_V1 } from './trip-river-fishing.js';
import type { WorldConfig } from '@garden-house/contracts';

export { GARDEN_HOME_V1 } from './garden-home.js';
export { CAMPING_TRIP_V1 } from './trip-camping.js';
export { BEACH_TRIP_V1 } from './trip-beach.js';
export { RIVER_FISHING_TRIP_V1 } from './trip-river-fishing.js';
export { DEFAULT_AGENT_PROFILES } from './agents.js';
export { DEFAULT_EVENT_RULES } from './rules.js';

/** Ordered list of map presets; Garden House remains the primary default map. */
export const WORLD_PRESETS: WorldConfig[] = [
  GARDEN_HOME_V1,
  CAMPING_TRIP_V1,
  BEACH_TRIP_V1,
  RIVER_FISHING_TRIP_V1,
];

export function getWorldPresetById(worldId: string): WorldConfig | undefined {
  return WORLD_PRESETS.find((w) => w.id === worldId);
}
