import type {
  EntityRuntimeState,
  PathCell,
  PathPoint,
  WallDefinition,
  WorldConfig,
  ZoneDefinition,
} from '@garden-house/contracts';

const DEFAULT_AGENT_CLEARANCE_METERS = 0.2;

export class OccupancyGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  readonly width: number;
  readonly depth: number;
  readonly navVersion: number;
  private readonly blocked: Uint8Array;

  constructor(
    config: WorldConfig,
    entities: EntityRuntimeState[],
    navVersion: number,
    clearanceMeters = DEFAULT_AGENT_CLEARANCE_METERS,
    floodedZoneIds: ReadonlySet<string> = new Set()
  ) {
    this.width = config.bounds.width;
    this.depth = config.bounds.depth;
    this.cellSize = config.bounds.cellSize;
    this.cols = Math.floor(this.width / this.cellSize);
    this.rows = Math.floor(this.depth / this.cellSize);
    this.navVersion = navVersion;
    this.blocked = new Uint8Array(this.cols * this.rows);

    for (const wall of config.walls) {
      this.rasterizeWall(wall, clearanceMeters);
    }

    for (const entity of entities) {
      if (entity.footprint.blocksNavigation) {
        this.rasterizeEntity(entity, clearanceMeters);
      }
    }

    if (floodedZoneIds.size > 0) {
      for (const zone of config.zones) {
        if (floodedZoneIds.has(zone.id)) {
          this.rasterizeZoneBlocked(zone);
        }
      }
    }
  }

  inBounds(col: number, row: number): boolean {
    return col >= 0 && col < this.cols && row >= 0 && row < this.rows;
  }

  isWalkable(col: number, row: number): boolean {
    if (!this.inBounds(col, row)) return false;
    return this.blocked[row * this.cols + col] === 0;
  }

  worldToCell(x: number, z: number): PathCell {
    const col = Math.floor(x / this.cellSize);
    const row = Math.floor(z / this.cellSize);
    return { col, row };
  }

  cellToWorld(col: number, row: number): PathPoint {
    return {
      x: (col + 0.5) * this.cellSize,
      z: (row + 0.5) * this.cellSize,
    };
  }

  findZoneAt(zones: ZoneDefinition[], x: number, z: number): string | null {
    for (const zone of zones) {
      if (
        x >= zone.bounds.minX &&
        x <= zone.bounds.maxX &&
        z >= zone.bounds.minZ &&
        z <= zone.bounds.maxZ
      ) {
        return zone.id;
      }
    }
    return null;
  }

  private markBlocked(col: number, row: number): void {
    if (this.inBounds(col, row)) {
      this.blocked[row * this.cols + col] = 1;
    }
  }

  private rasterizeZoneBlocked(zone: ZoneDefinition): void {
    const minCol = Math.max(0, Math.floor(zone.bounds.minX / this.cellSize));
    const maxCol = Math.min(this.cols - 1, Math.floor((zone.bounds.maxX - 0.01) / this.cellSize));
    const minRow = Math.max(0, Math.floor(zone.bounds.minZ / this.cellSize));
    const maxRow = Math.min(this.rows - 1, Math.floor((zone.bounds.maxZ - 0.01) / this.cellSize));
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        this.markBlocked(col, row);
      }
    }
  }

  private rasterizeWall(wall: WallDefinition, clearance: number): void {
    const pad = wall.thickness / 2 + clearance;
    const minX = Math.min(wall.x1, wall.x2) - pad;
    const maxX = Math.max(wall.x1, wall.x2) + pad;
    const minZ = Math.min(wall.z1, wall.z2) - pad;
    const maxZ = Math.max(wall.z1, wall.z2) + pad;

    const minCol = Math.max(0, Math.floor(minX / this.cellSize));
    const maxCol = Math.min(this.cols - 1, Math.floor(maxX / this.cellSize));
    const minRow = Math.max(0, Math.floor(minZ / this.cellSize));
    const maxRow = Math.min(this.rows - 1, Math.floor(maxZ / this.cellSize));

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const center = this.cellToWorld(col, row);
        const dist = pointToSegmentDistance(center.x, center.z, wall.x1, wall.z1, wall.x2, wall.z2);
        if (dist <= pad) {
          this.markBlocked(col, row);
        }
      }
    }
  }

  private rasterizeEntity(entity: EntityRuntimeState, clearance: number): void {
    const halfW = (entity.footprint.width * entity.transform.scale) / 2;
    const halfD = (entity.footprint.depth * entity.transform.scale) / 2;
    const cos = Math.abs(Math.cos(entity.transform.yaw));
    const sin = Math.abs(Math.sin(entity.transform.yaw));
    // Conservative rotated AABB
    const aabbHalfW = halfW * cos + halfD * sin + clearance;
    const aabbHalfD = halfW * sin + halfD * cos + clearance;

    const minX = entity.transform.x - aabbHalfW;
    const maxX = entity.transform.x + aabbHalfW;
    const minZ = entity.transform.z - aabbHalfD;
    const maxZ = entity.transform.z + aabbHalfD;

    const minCol = Math.max(0, Math.floor(minX / this.cellSize));
    const maxCol = Math.min(this.cols - 1, Math.floor(maxX / this.cellSize));
    const minRow = Math.max(0, Math.floor(minZ / this.cellSize));
    const maxRow = Math.min(this.rows - 1, Math.floor(maxZ / this.cellSize));

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const center = this.cellToWorld(col, row);
        if (
          center.x >= minX &&
          center.x <= maxX &&
          center.z >= minZ &&
          center.z <= maxZ
        ) {
          this.markBlocked(col, row);
        }
      }
    }
  }
}

function pointToSegmentDistance(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number
): number {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) return Math.hypot(px - x1, pz - z1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / lenSq));
  const projX = x1 + t * dx;
  const projZ = z1 + t * dz;
  return Math.hypot(px - projX, pz - projZ);
}
