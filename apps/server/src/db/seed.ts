import {
  DEFAULT_AGENT_PROFILES,
  DEFAULT_EVENT_RULES,
  GARDEN_HOME_V1,
} from '@garden-house/presets';
import { closeDbPool, getDbPool } from './pool.js';
import { loadEnv } from '../config/env.js';

const BUILTIN_ASSETS = [
  {
    id: 'prim_monas',
    name: 'Monas Monument (Primitive)',
    storageKey: 'builtin:prim_monas',
    format: 'primitive',
    checksum: 'builtin_prim_monas_v1',
    license: 'Original primitive approximation (CC0 / project-owned)',
    metadata: { defaultFootprint: { width: 1.5, depth: 1.5, blocksNavigation: true }, tags: ['landmark', 'novel', 'interesting'] },
  },
  {
    id: 'prim_table',
    name: 'Wooden Table',
    storageKey: 'builtin:prim_table',
    format: 'primitive',
    checksum: 'builtin_prim_table_v1',
    license: 'Original primitive (project-owned)',
    metadata: { defaultFootprint: { width: 1.4, depth: 1.0, blocksNavigation: true }, tags: ['social', 'comfort'] },
  },
  {
    id: 'prim_plant',
    name: 'Potted Plant',
    storageKey: 'builtin:prim_plant',
    format: 'primitive',
    checksum: 'builtin_prim_plant_v1',
    license: 'Original primitive (project-owned)',
    metadata: { defaultFootprint: { width: 0.6, depth: 0.6, blocksNavigation: true }, tags: ['nature', 'tidy'] },
  },
];

export async function runSeed(databaseUrl: string, refresh = false): Promise<void> {
  const db = getDbPool(databaseUrl);

  if (refresh) {
    await db.query(
      `INSERT INTO worlds (id, name, config_json, config_version)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), config_json = VALUES(config_json), config_version = VALUES(config_version)`,
      [
        GARDEN_HOME_V1.id,
        GARDEN_HOME_V1.name,
        JSON.stringify(GARDEN_HOME_V1),
        GARDEN_HOME_V1.configVersion,
      ]
    );
    for (const profile of DEFAULT_AGENT_PROFILES) {
      await db.query(
        `INSERT INTO agent_profiles (agent_id, profile_json, profile_version)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE profile_json = VALUES(profile_json), profile_version = VALUES(profile_version)`,
        [profile.id, JSON.stringify(profile), profile.profileVersion]
      );
    }
    for (const rule of DEFAULT_EVENT_RULES) {
      await db.query(
        `INSERT INTO event_rules (id, world_id, version, enabled, definition_json)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE version = VALUES(version), enabled = VALUES(enabled), definition_json = VALUES(definition_json)`,
        [rule.id, GARDEN_HOME_V1.id, rule.version, rule.enabled ? 1 : 0, JSON.stringify(rule)]
      );
    }
    for (const asset of BUILTIN_ASSETS) {
      await db.query(
        `INSERT IGNORE INTO assets (id, name, storage_key, format, checksum, metadata_json, license, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        [asset.id, asset.name, asset.storageKey, asset.format, asset.checksum, JSON.stringify(asset.metadata), asset.license]
      );
    }
    return;
  }

  // Idempotent insert: preserves operator edits if world or profiles already exist
  await db.query(
    `INSERT IGNORE INTO worlds (id, name, config_json, config_version)
     VALUES (?, ?, ?, ?)`,
    [
      GARDEN_HOME_V1.id,
      GARDEN_HOME_V1.name,
      JSON.stringify(GARDEN_HOME_V1),
      GARDEN_HOME_V1.configVersion,
    ]
  );

  for (const profile of DEFAULT_AGENT_PROFILES) {
    await db.query(
      `INSERT IGNORE INTO agent_profiles (agent_id, profile_json, profile_version)
       VALUES (?, ?, ?)`,
      [profile.id, JSON.stringify(profile), profile.profileVersion]
    );
  }

  for (const rule of DEFAULT_EVENT_RULES) {
    await db.query(
      `INSERT IGNORE INTO event_rules (id, world_id, version, enabled, definition_json)
       VALUES (?, ?, ?, ?, ?)`,
      [rule.id, GARDEN_HOME_V1.id, rule.version, rule.enabled ? 1 : 0, JSON.stringify(rule)]
    );
  }

  for (const asset of BUILTIN_ASSETS) {
    await db.query(
      `INSERT IGNORE INTO assets (id, name, storage_key, format, checksum, metadata_json, license, size_bytes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [asset.id, asset.name, asset.storageKey, asset.format, asset.checksum, JSON.stringify(asset.metadata), asset.license]
    );
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('seed.ts')) {
  const env = loadEnv();
  const refresh = process.argv.includes('--refresh');
  runSeed(env.DATABASE_URL, refresh)
    .then(async () => {
      console.log('Seed completed (world: garden_home_v1, agents: 5).');
      await closeDbPool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Seed failed:', err instanceof Error ? err.message : err);
      await closeDbPool();
      process.exit(1);
    });
}
