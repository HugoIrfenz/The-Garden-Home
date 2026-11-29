import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getRepoRoot } from '../config/env.js';

export const DEFAULT_MAX_ASSET_BYTES = 20 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_CHUNK_JSON = 0x4e4f534a; // "JSON"

export interface GlbValidationResult {
  ok: boolean;
  error?: string;
  statusCode?: 400 | 413;
  checksum?: string;
  gltfJson?: Record<string, unknown>;
}

export function validateGlbBuffer(
  buffer: Buffer,
  maxBytes = DEFAULT_MAX_ASSET_BYTES
): GlbValidationResult {
  if (buffer.byteLength > maxBytes) {
    return { ok: false, statusCode: 413, error: `Asset exceeds max size (${maxBytes} bytes)` };
  }
  if (buffer.byteLength < 20) {
    return { ok: false, statusCode: 400, error: 'File too small to be a valid GLB' };
  }

  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  const totalLength = buffer.readUInt32LE(8);

  if (magic !== GLB_MAGIC || version !== 2) {
    return { ok: false, statusCode: 400, error: 'Invalid GLB header (expected glTF v2 binary)' };
  }
  if (totalLength !== buffer.byteLength) {
    return { ok: false, statusCode: 400, error: 'GLB length header does not match file size' };
  }

  const chunk0Length = buffer.readUInt32LE(12);
  const chunk0Type = buffer.readUInt32LE(16);
  if (chunk0Type !== GLB_CHUNK_JSON || 20 + chunk0Length > buffer.byteLength) {
    return { ok: false, statusCode: 400, error: 'Invalid GLB JSON chunk' };
  }

  const jsonStr = buffer.subarray(20, 20 + chunk0Length).toString('utf8').replace(/\0+$/, '');
  let gltfJson: Record<string, unknown>;
  try {
    gltfJson = JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    return { ok: false, statusCode: 400, error: 'Malformed GLB JSON chunk' };
  }

  // Reject external URIs or path traversal in buffers/images
  for (const listKey of ['buffers', 'images'] as const) {
    const arr = gltfJson[listKey];
    if (Array.isArray(arr)) {
      for (const item of arr) {
        if (item && typeof item === 'object' && 'uri' in item && typeof item.uri === 'string') {
          const uri = item.uri.trim();
          if (
            uri.startsWith('http://') ||
            uri.startsWith('https://') ||
            uri.startsWith('file://') ||
            uri.includes('..')
          ) {
            return {
              ok: false,
              statusCode: 400,
              error: `External or traversal URI rejected in GLB (${listKey})`,
            };
          }
        }
      }
    }
  }

  const checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  return { ok: true, checksum, gltfJson };
}

export function getAssetStorageDir(): string {
  return path.join(getRepoRoot(), 'storage', 'assets');
}

export async function saveValidatedGlb(buffer: Buffer): Promise<string> {
  const dir = getAssetStorageDir();
  await fs.mkdir(dir, { recursive: true });
  const key = `${crypto.randomUUID()}.glb`;
  await fs.writeFile(path.join(dir, key), buffer);
  return key;
}

export async function readStoredGlb(storageKey: string): Promise<Buffer | null> {
  if (!/^[a-zA-Z0-9_-]+\.glb$/.test(storageKey)) return null;
  try {
    return await fs.readFile(path.join(getAssetStorageDir(), storageKey));
  } catch {
    return null;
  }
}
