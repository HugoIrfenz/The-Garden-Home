import type { PathCell, PathPoint, PathResult } from '@garden-house/contracts';
import type { OccupancyGrid } from './grid.js';

const NEIGHBOR_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], // North
  [1, 0],  // East
  [0, 1],  // South
  [-1, 0], // West
];

interface AStarNode {
  col: number;
  row: number;
  g: number;
  f: number;
}

export function findPathAStar(
  grid: OccupancyGrid,
  startWorld: PathPoint,
  targetWorld: PathPoint
): PathResult {
  const startCell = grid.worldToCell(startWorld.x, startWorld.z);
  const targetCell = grid.worldToCell(targetWorld.x, targetWorld.z);

  if (!grid.isWalkable(startCell.col, startCell.row)) {
    return {
      status: 'INVALID_START',
      navVersion: grid.navVersion,
      cells: [],
      waypoints: [],
      distanceMeters: 0,
      expandedNodes: 0,
    };
  }

  if (!grid.isWalkable(targetCell.col, targetCell.row)) {
    return {
      status: 'INVALID_TARGET',
      navVersion: grid.navVersion,
      cells: [],
      waypoints: [],
      distanceMeters: 0,
      expandedNodes: 0,
    };
  }

  if (startCell.col === targetCell.col && startCell.row === targetCell.row) {
    return {
      status: 'ALREADY_THERE',
      navVersion: grid.navVersion,
      cells: [startCell],
      waypoints: [grid.cellToWorld(startCell.col, startCell.row)],
      distanceMeters: 0,
      expandedNodes: 1,
    };
  }

  const totalCells = grid.cols * grid.rows;
  const gScore = new Float64Array(totalCells).fill(Infinity);
  const cameFrom = new Int32Array(totalCells).fill(-1);
  const closed = new Uint8Array(totalCells);

  const startIdx = startCell.row * grid.cols + startCell.col;
  const targetIdx = targetCell.row * grid.cols + targetCell.col;

  gScore[startIdx] = 0;
  const open: AStarNode[] = [
    {
      col: startCell.col,
      row: startCell.row,
      g: 0,
      f: manhattan(startCell.col, startCell.row, targetCell.col, targetCell.row),
    },
  ];

  let expandedNodes = 0;

  while (open.length > 0) {
    // Deterministic lowest f, then lowest g, then row/col order
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      const a = open[i];
      const b = open[bestPos];
      if (a.f < b.f || (a.f === b.f && a.g > b.g)) {
        bestPos = i;
      }
    }

    const current = open[bestPos];
    open.splice(bestPos, 1);

    const currentIdx = current.row * grid.cols + current.col;
    if (closed[currentIdx]) continue;
    closed[currentIdx] = 1;
    expandedNodes++;

    if (currentIdx === targetIdx) {
      const cells = reconstructCells(cameFrom, targetIdx, grid.cols);
      const waypoints = cells.map((c) => grid.cellToWorld(c.col, c.row));
      return {
        status: 'FOUND',
        navVersion: grid.navVersion,
        cells,
        waypoints,
        distanceMeters: (cells.length - 1) * grid.cellSize,
        expandedNodes,
      };
    }

    for (const [dc, dr] of NEIGHBOR_DIRS) {
      const nc = current.col + dc;
      const nr = current.row + dr;
      if (!grid.isWalkable(nc, nr)) continue;

      const nIdx = nr * grid.cols + nc;
      if (closed[nIdx]) continue;

      const tentativeG = current.g + 1;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = currentIdx;
        gScore[nIdx] = tentativeG;
        const f = tentativeG + manhattan(nc, nr, targetCell.col, targetCell.row);
        open.push({ col: nc, row: nr, g: tentativeG, f });
      }
    }
  }

  return {
    status: 'NO_PATH',
    navVersion: grid.navVersion,
    cells: [],
    waypoints: [],
    distanceMeters: 0,
    expandedNodes,
  };
}

function manhattan(c1: number, r1: number, c2: number, r2: number): number {
  return Math.abs(c1 - c2) + Math.abs(r1 - r2);
}

function reconstructCells(cameFrom: Int32Array, targetIdx: number, cols: number): PathCell[] {
  const cells: PathCell[] = [];
  let idx = targetIdx;
  while (idx !== -1) {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    cells.push({ col, row });
    idx = cameFrom[idx];
  }
  cells.reverse();
  return cells;
}
