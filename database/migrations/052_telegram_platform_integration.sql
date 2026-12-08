CREATE TABLE telegram_platform_integration (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    integration_key ENUM('telegram') NOT NULL DEFAULT 'telegram',
    requested_enabled TINYINT UNSIGNED NULL,
    changed_at_utc DATETIME(6) NULL,
    changed_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    test_status ENUM('passed','failed','limited') NULL,
    test_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    tested_at_utc DATETIME(6) NULL,
    tested_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    last_worker_at_utc DATETIME(6) NULL,
    last_worker_status ENUM('succeeded','failed') NULL,
    PRIMARY KEY (environment_scope,integration_key),
    CONSTRAINT ck_telegram_platform_enabled CHECK (requested_enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
