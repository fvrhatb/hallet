CREATE TABLE system_cron_heartbeats (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    job_key ENUM('notification_worker','whatsapp','support_email') NOT NULL,
    run_token BINARY(16) NOT NULL,
    last_started_at_utc DATETIME(6) NOT NULL,
    last_finished_at_utc DATETIME(6) NULL,
    last_success_at_utc DATETIME(6) NULL,
    last_status ENUM('running','succeeded','failed','skipped') NOT NULL,
    last_error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    PRIMARY KEY (environment_scope,job_key),
    CONSTRAINT ck_cron_heartbeat_finished CHECK ((last_status='running') = (last_finished_at_utc IS NULL)),
    CONSTRAINT ck_cron_heartbeat_error CHECK ((last_status='failed') = (last_error_code IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
