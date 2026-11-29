import { z } from 'zod';

export const ActionTypeSchema = z.enum([
  'WAIT',
  'MOVE_TO',
  'INSPECT',
  'OBSERVE',
  'REST',
  'OPEN',
  'CLOSE',
  'DISPLACE',
  'CLEAN_UP',
  'COMMUNICATE',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const TaskStateSchema = z.enum([
  'PROPOSED',
  'REJECTED',
  'QUEUED',
  'PLANNING',
  'MOVING',
  'INTERACTING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);
export type TaskState = z.infer<typeof TaskStateSchema>;

export interface PathCell {
  col: number;
  row: number;
}

export interface PathPoint {
  x: number;
  z: number;
}

export interface PathResult {
  status: 'FOUND' | 'ALREADY_THERE' | 'NO_PATH' | 'INVALID_START' | 'INVALID_TARGET';
  navVersion: number;
  cells: PathCell[];
  waypoints: PathPoint[];
  distanceMeters: number;
  expandedNodes: number;
}

export interface AgentTaskSummary {
  id: string;
  runId: string;
  agentId: string;
  action: ActionType;
  targetType: 'POINT' | 'ZONE' | 'ENTITY' | 'AGENT' | 'NONE';
  targetId?: string;
  targetPoint?: PathPoint;
  state: TaskState;
  navVersion: number;
  waypoints: PathPoint[];
  waypointIndex: number;
  createdSimTime: number;
  startedSimTime?: number;
  finishedSimTime?: number;
  failureCode?: string;
  resultSummary?: string;
}
