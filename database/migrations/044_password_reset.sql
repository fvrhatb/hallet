CREATE TABLE password_reset_challenges (
    address_key BINARY(32) NOT NULL PRIMARY KEY,
    request_hash BINARY(32) NULL,
    code_hash BINARY(32) NULL,
    panel ENUM('customer','staff','owner','platform') NULL,
    business_slug VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
    account_id BIGINT UNSIGNED NULL,
    credential_key BINARY(32) NULL,
    expires_at DATETIME(6) NULL,
    sent_at DATETIME(6) NULL,
    window_start DATETIME(6) NULL,
    send_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    UNIQUE KEY uq_password_reset_request (request_hash),
    KEY ix_password_reset_sent (sent_at)
) ENGINE=InnoDB;

CREATE TABLE platform_primary_credentials (
    config_key BINARY(32) NOT NULL PRIMARY KEY,
    password_hash VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NULL,
    updated_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)) ON UPDATE CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;

CREATE TABLE platform_operator_credentials (
    operator_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    password_hash VARCHAR(191) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    updated_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)) ON UPDATE CURRENT_TIMESTAMP(6),
    CONSTRAINT fk_platform_operator_password FOREIGN KEY (operator_id) REFERENCES platform_operators (id) ON DELETE CASCADE
) ENGINE=InnoDB;
