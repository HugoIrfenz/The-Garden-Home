CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(64) PRIMARY KEY,
  applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS worlds (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  config_json JSON NOT NULL,
  config_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_profiles (
  agent_id VARCHAR(64) PRIMARY KEY,
  profile_json JSON NOT NULL,
  profile_version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS simulation_runs (
  id CHAR(36) PRIMARY KEY,
  world_id VARCHAR(64) NOT NULL,
  seed BIGINT UNSIGNED NOT NULL,
  status VARCHAR(24) NOT NULL,
  config_snapshot_json JSON NOT NULL,
  profile_snapshot_json JSON NOT NULL,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at DATETIME(3) NULL,
  INDEX idx_run_world_time (world_id, started_at),
  CONSTRAINT fk_run_world FOREIGN KEY (world_id) REFERENCES worlds(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS world_snapshots (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  sim_time BIGINT UNSIGNED NOT NULL,
  state_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_snapshot_run_rev (run_id, revision),
  CONSTRAINT fk_snapshot_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS world_events (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  seq BIGINT UNSIGNED NOT NULL,
  type VARCHAR(64) NOT NULL,
  source_type VARCHAR(32) NOT NULL,
  source_id VARCHAR(128) NULL,
  causation_id CHAR(36) NULL,
  sim_time BIGINT UNSIGNED NOT NULL,
  payload_json JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_event_run_seq (run_id, seq),
  INDEX idx_event_run_type_time (run_id, type, sim_time),
  CONSTRAINT fk_event_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_tasks (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  agent_id VARCHAR(64) NOT NULL,
  action VARCHAR(32) NOT NULL,
  target_json JSON NOT NULL,
  status VARCHAR(24) NOT NULL,
  result_summary VARCHAR(255) NULL,
  failure_code VARCHAR(64) NULL,
  created_sim_time BIGINT UNSIGNED NOT NULL,
  started_sim_time BIGINT UNSIGNED NULL,
  finished_sim_time BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_task_run_agent_time (run_id, agent_id, created_sim_time),
  INDEX idx_task_status (status),
  CONSTRAINT fk_task_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS agent_trajectories (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  agent_id VARCHAR(64) NOT NULL,
  task_id CHAR(36) NULL,
  sim_time BIGINT UNSIGNED NOT NULL,
  x DOUBLE NOT NULL,
  z DOUBLE NOT NULL,
  zone_id VARCHAR(64) NULL,
  sample_type VARCHAR(24) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_traj_run_agent_time (run_id, agent_id, sim_time),
  CONSTRAINT fk_traj_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS command_receipts (
  id CHAR(36) PRIMARY KEY,
  run_id CHAR(36) NOT NULL,
  scope VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  status VARCHAR(24) NOT NULL,
  result_json JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_cmd_idempotency (run_id, scope, idempotency_key),
  CONSTRAINT fk_cmd_run FOREIGN KEY (run_id) REFERENCES simulation_runs(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
