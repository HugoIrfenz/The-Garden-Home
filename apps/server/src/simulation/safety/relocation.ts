import type {
  AgentRuntimeState,
  PathPoint,
  WorldConfig,
} from '@garden-house/contracts';
import type { OccupancyGrid } from '../navigation/grid.js';

export interface SafetyRelocationRecord {
  agentId: string;
  from: PathPoint;
  to: PathPoint;
  toZoneId: string;
  reason: string;
}

export function findAnySafeWalkableCell(
  config: WorldConfig,
  grid: OccupancyGrid,
  excludeAgents: AgentRuntimeState[] = []
): { point: PathPoint; zoneId: string } | null {
  for (const safeId of config.safeZoneIds) {
    const zone = config.zones.find((z) => z.id === safeId);
    if (!zone) continue;

    const minCol = Math.max(0, Math.floor(zone.bounds.minX / grid.cellSize));
    const maxCol = Math.min(grid.cols - 1, Math.floor((zone.bounds.maxX - 0.01) / grid.cellSize));
    const minRow = Math.max(0, Math.floor(zone.bounds.minZ / grid.cellSize));
    const maxRow = Math.min(grid.rows - 1, Math.floor((zone.bounds.maxZ - 0.01) / grid.cellSize));

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        if (!grid.isWalkable(col, row)) continue;
        const pt = grid.cellToWorld(col, row);
        const occupied = excludeAgents.some(
          (a) => Math.hypot(a.x - pt.x, a.z - pt.z) < 0.5
        );
        if (!occupied) {
          return { point: pt, zoneId: zone.id };
        }
      }
    }
  }
  return null;
}

export function relocateStrandedAgents(
  agents: Iterable<AgentRuntimeState>,
  config: WorldConfig,
  grid: OccupancyGrid,
  reason = 'Zone became non-walkable'
): SafetyRelocationRecord[] {
  const relocations: SafetyRelocationRecord[] = [];
  const allAgents = Array.from(agents);

  for (const agent of allAgents) {
    const cell = grid.worldToCell(agent.x, agent.z);
    if (grid.isWalkable(cell.col, cell.row)) continue;

    const safe = findAnySafeWalkableCell(config, grid, allAgents);
    if (!safe) continue;

    const from = { x: agent.x, z: agent.z };
    agent.x = safe.point.x;
    agent.z = safe.point.z;
    agent.zoneId = safe.zoneId;
    relocations.push({
      agentId: agent.id,
      from,
      to: safe.point,
      toZoneId: safe.zoneId,
      reason,
    });
  }

  return relocations;
}
