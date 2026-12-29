export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/**
 * Portable, versioned SQL migrations for the L2 domain kernel database.
 * Keep column types standard (TEXT / INTEGER) so a future Postgres port shares the same contract.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "slice1_kernel_foundation",
    sql: `
      CREATE TABLE IF NOT EXISTS server_state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_meta (
        session_id TEXT PRIMARY KEY,
        owner_actor_id TEXT,
        entity_uri TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        group_id TEXT,
        in_flight_turn_json TEXT,
        last_turn_failure_json TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        ts TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        owner_actor_id TEXT,
        grant_id TEXT,
        action TEXT NOT NULL,
        target_uri TEXT,
        outcome TEXT NOT NULL,
        detail_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs (ts DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs (actor_id, ts DESC);
      CREATE INDEX IF NOT EXISTS idx_session_meta_entity ON session_meta (entity_uri);
    `,
  },
  {
    version: 2,
    name: "slice2a_entity_datasets_scheduler",
    sql: `
      CREATE TABLE IF NOT EXISTS entity_links (
        left_uri TEXT NOT NULL,
        right_uri TEXT NOT NULL,
        relation TEXT NOT NULL,
        extension_id TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (left_uri, right_uri, relation)
      );
      CREATE INDEX IF NOT EXISTS idx_entity_links_left ON entity_links (left_uri);
      CREATE INDEX IF NOT EXISTS idx_entity_links_right ON entity_links (right_uri);

      CREATE TABLE IF NOT EXISTS datasets (
        dataset_id TEXT PRIMARY KEY,
        owner_extension_id TEXT,
        schema_version INTEGER NOT NULL DEFAULT 1,
        current_snapshot_id TEXT,
        stale_after_ms INTEGER NOT NULL DEFAULT 3600000,
        last_synced_at TEXT,
        last_sync_status TEXT NOT NULL DEFAULT 'never',
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dataset_snapshots (
        snapshot_id TEXT PRIMARY KEY,
        dataset_id TEXT NOT NULL,
        row_count INTEGER NOT NULL,
        checksum TEXT NOT NULL,
        status TEXT NOT NULL,
        quality_report_json TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (dataset_id) REFERENCES datasets (dataset_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_dataset_snapshots_ds
        ON dataset_snapshots (dataset_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS dataset_payloads (
        snapshot_id TEXT PRIMARY KEY,
        rows_json TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        FOREIGN KEY (snapshot_id) REFERENCES dataset_snapshots (snapshot_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sync_cursors (
        dataset_id TEXT NOT NULL,
        source_system TEXT NOT NULL,
        source_scope TEXT NOT NULL,
        cursor_value TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (dataset_id, source_system, source_scope),
        FOREIGN KEY (dataset_id) REFERENCES datasets (dataset_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY,
        operation_id TEXT NOT NULL,
        extension_id TEXT,
        owner_actor_id TEXT NOT NULL,
        grant_id TEXT,
        trigger_json TEXT NOT NULL,
        misfire_policy TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        stale_after_ms INTEGER NOT NULL DEFAULT 3600000,
        next_run_at TEXT,
        last_success_at TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS job_runs (
        run_id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        scheduled_for TEXT NOT NULL,
        trigger_source TEXT NOT NULL,
        status TEXT NOT NULL,
        lease_owner TEXT,
        lease_expires_at TEXT,
        fencing_token INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        started_at TEXT,
        finished_at TEXT,
        UNIQUE (job_id, scheduled_for),
        FOREIGN KEY (job_id) REFERENCES jobs (job_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_job_runs_job_started
        ON job_runs (job_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_job_runs_status_lease
        ON job_runs (status, lease_expires_at);
    `,
  },
  {
    version: 3,
    name: "slice3_4_approvals_changesets_extensions_snapshots",
    sql: `
      CREATE TABLE IF NOT EXISTS standing_grants (
        grant_id TEXT PRIMARY KEY,
        owner_actor_id TEXT NOT NULL,
        allowed_operations_json TEXT NOT NULL,
        allowed_scopes_json TEXT NOT NULL,
        max_risk_level TEXT NOT NULL,
        max_affected_rows INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS approvals (
        approval_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        requester_actor_id TEXT NOT NULL,
        owner_actor_id TEXT,
        target_scope TEXT NOT NULL,
        session_id TEXT,
        job_run_id TEXT,
        changeset_id TEXT,
        entity_uris_json TEXT NOT NULL,
        risk_level TEXT NOT NULL,
        canonical_args_hash TEXT NOT NULL,
        preimage_hash TEXT,
        diff_json TEXT NOT NULL,
        required_role TEXT NOT NULL,
        title TEXT,
        message TEXT,
        expires_at TEXT NOT NULL,
        decided_by_actor_id TEXT,
        decided_at TEXT,
        decision_reason TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_approvals_status_expires
        ON approvals (status, expires_at);
      CREATE INDEX IF NOT EXISTS idx_approvals_scope
        ON approvals (target_scope, created_at DESC);

      CREATE TABLE IF NOT EXISTS changesets (
        changeset_id TEXT PRIMARY KEY,
        operation_id TEXT NOT NULL,
        requester_actor_id TEXT NOT NULL,
        owner_actor_id TEXT,
        target_scope TEXT NOT NULL,
        status TEXT NOT NULL,
        preimage_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS changeset_steps (
        changeset_id TEXT NOT NULL,
        step_id TEXT NOT NULL,
        depends_on_json TEXT NOT NULL,
        operation_id TEXT NOT NULL,
        target_uri TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        canonical_args_hash TEXT NOT NULL,
        expected_preimage_hash TEXT,
        before_json TEXT,
        after_json TEXT,
        outcome TEXT NOT NULL,
        recovery_hint TEXT,
        error_message TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (changeset_id, step_id),
        FOREIGN KEY (changeset_id) REFERENCES changesets (changeset_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_changeset_steps_outcome
        ON changeset_steps (outcome);

      CREATE TABLE IF NOT EXISTS findings (
        finding_id TEXT PRIMARY KEY,
        extension_id TEXT NOT NULL,
        check_id TEXT NOT NULL,
        entity_uri TEXT,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        dedupe_key TEXT NOT NULL UNIQUE,
        job_run_id TEXT,
        detail_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_findings_status_sev
        ON findings (status, severity, updated_at DESC);

      CREATE TABLE IF NOT EXISTS data_snapshots (
        data_ref TEXT PRIMARY KEY,
        session_id TEXT,
        tool_call_id TEXT,
        payload_path TEXT NOT NULL,
        byte_size INTEGER NOT NULL,
        row_count INTEGER,
        preview_json TEXT,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_data_snapshots_expires
        ON data_snapshots (expires_at);

      CREATE TABLE IF NOT EXISTS extension_revisions (
        extension_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        scope TEXT NOT NULL,
        owner_actor_id TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        checksum TEXT NOT NULL,
        validation_errors_json TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (extension_id, version)
      );

      CREATE TABLE IF NOT EXISTS ui_action_states (
        session_id TEXT NOT NULL,
        action_id TEXT NOT NULL,
        action_type TEXT NOT NULL,
        status TEXT NOT NULL,
        result_json TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (session_id, action_id)
      );
    `,
  },
  {
    version: 4,
    name: "slice4_openui_safe_mutations",
    sql: `
      ALTER TABLE ui_action_states ADD COLUMN card_id TEXT;
      ALTER TABLE ui_action_states ADD COLUMN operation_id TEXT;
      ALTER TABLE ui_action_states ADD COLUMN request_hash TEXT;
      ALTER TABLE ui_action_states ADD COLUMN changeset_id TEXT;
      ALTER TABLE ui_action_states ADD COLUMN approval_id TEXT;
      ALTER TABLE ui_action_states ADD COLUMN entity_uris_json TEXT;
      ALTER TABLE ui_action_states ADD COLUMN expected_preimage_hash TEXT;

      CREATE TABLE IF NOT EXISTS session_context_receipts (
        receipt_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        action_id TEXT NOT NULL,
        entity_uri TEXT NOT NULL,
        summary TEXT NOT NULL,
        outcome TEXT NOT NULL,
        new_preimage_hash TEXT,
        created_at TEXT NOT NULL,
        consumed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_context_receipts_session
        ON session_context_receipts (session_id, consumed_at, created_at);
    `,
  },
  {
    version: 5,
    name: "slice5_cli_audit_correlation",
    sql: `
      ALTER TABLE audit_logs ADD COLUMN session_id TEXT;
      ALTER TABLE audit_logs ADD COLUMN tool_call_id TEXT;
      ALTER TABLE audit_logs ADD COLUMN changeset_id TEXT;
      ALTER TABLE audit_logs ADD COLUMN approval_id TEXT;
      ALTER TABLE audit_logs ADD COLUMN cli_name TEXT;
      ALTER TABLE audit_logs ADD COLUMN cli_version TEXT;
      ALTER TABLE audit_logs ADD COLUMN command_path TEXT;
      ALTER TABLE audit_logs ADD COLUMN mode TEXT;
      ALTER TABLE audit_logs ADD COLUMN exit_code INTEGER;
      ALTER TABLE audit_logs ADD COLUMN duration_ms INTEGER;
      ALTER TABLE audit_logs ADD COLUMN data_ref TEXT;

      CREATE INDEX IF NOT EXISTS idx_audit_logs_session
        ON audit_logs (session_id, ts DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_cli
        ON audit_logs (cli_name, ts DESC);
    `,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
