import type {
  EntityRuntimeState,
  PathPoint,
  PathResult,
  ZoneDefinition,
} from '@garden-house/contracts';
import { findPathAStar } from './astar.js';
import type { OccupancyGrid } from './grid.js';

export function resolveNearestWalkablePoint(
  grid: OccupancyGrid,
  target: PathPoint,
  maxRadiusCells = 4
): PathPoint | null {
  const base = grid.worldToCell(target.x, target.z);
  if (grid.isWalkable(base.col, base.row)) {
    return grid.cellToWorld(base.col, base.row);
  }

  for (let radius = 1; radius <= maxRadiusCells; radius++) {
    let best: PathPoint | null = null;
    let bestDist = Infinity;
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        if (Math.abs(dc) !== radius && Math.abs(dr) !== radius) continue;
        const c = base.col + dc;
        const r = base.row + dr;
        if (!grid.isWalkable(c, r)) continue;
        const worldPt = grid.cellToWorld(c, r);
        const dist = Math.hypot(worldPt.x - target.x, worldPt.z - target.z);
        if (dist < bestDist) {
          bestDist = dist;
          best = worldPt;
        }
      }
    }
    if (best) return best;
  }

  return null;
}

export function findEntityInteractionPath(
  grid: OccupancyGrid,
  from: PathPoint,
  entity: EntityRuntimeState
): { point: PathPoint; path: PathResult } | null {
  const candidates: PathPoint[] = [];

  if (entity.interactionPoints && entity.interactionPoints.length > 0) {
    for (const offset of entity.interactionPoints) {
      candidates.push({
        x: entity.transform.x + offset.dx,
        z: entity.transform.z + offset.dz,
      });
    }
  } else {
    const halfW = (entity.footprint.width * entity.transform.scale) / 2 + grid.cellSize;
    const halfD = (entity.footprint.depth * entity.transform.scale) / 2 + grid.cellSize;
    candidates.push(
      { x: entity.transform.x, z: entity.transform.z + halfD },
      { x: entity.transform.x, z: entity.transform.z - halfD },
      { x: entity.transform.x + halfW, z: entity.transform.z },
      { x: entity.transform.x - halfW, z: entity.transform.z }
    );
  }

  let bestResult: { point: PathPoint; path: PathResult } | null = null;
  for (const raw of candidates) {
    const walkable = resolveNearestWalkablePoint(grid, raw, 2);
    if (!walkable) continue;
    const path = findPathAStar(grid, from, walkable);
    if (path.status === 'FOUND' || path.status === 'ALREADY_THERE') {
      if (!bestResult || path.distanceMeters < bestResult.path.distanceMeters) {
        bestResult = { point: walkable, path };
      }
    }
  }

  return bestResult;
}

export function findZoneWalkablePoint(
  grid: OccupancyGrid,
  zone: ZoneDefinition
): PathPoint | null {
  const center: PathPoint = {
    x: (zone.bounds.minX + zone.bounds.maxX) / 2,
    z: (zone.bounds.minZ + zone.bounds.maxZ) / 2,
  };
  const direct = resolveNearestWalkablePoint(grid, center, 4);
  if (direct) return direct;

  const minCol = Math.max(0, Math.floor(zone.bounds.minX / grid.cellSize));
  const maxCol = Math.min(grid.cols - 1, Math.floor(zone.bounds.maxX / grid.cellSize));
  const minRow = Math.max(0, Math.floor(zone.bounds.minZ / grid.cellSize));
  const maxRow = Math.min(grid.rows - 1, Math.floor(zone.bounds.maxZ / grid.cellSize));

  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      if (grid.isWalkable(col, row)) {
        return grid.cellToWorld(col, row);
      }
    }
  }

  return null;
}
