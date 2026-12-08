CREATE TABLE phone_verification_destinations (
    phone_hash BINARY(32) NOT NULL PRIMARY KEY,
    scope_hash BINARY(32) NULL,
    challenge_hash BINARY(32) NULL,
    provider_ref VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NULL,
    expires_at DATETIME(6) NULL,
    scope_until DATETIME(6) NULL,
    last_sent_at DATETIME(6) NULL,
    window_start DATETIME(6) NULL,
    send_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    operation_nonce BINARY(16) NULL,
    operation_until DATETIME(6) NULL,
    KEY ix_phone_verification_destinations_window (window_start),
    CONSTRAINT ck_phone_verification_attempts CHECK (send_count <= 3 AND attempt_count <= 5)
) ENGINE=InnoDB;

CREATE TABLE phone_verification_approvals (
    challenge_hash BINARY(32) NOT NULL PRIMARY KEY,
    phone_hash BINARY(32) NOT NULL,
    scope_hash BINARY(32) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_phone_verification_approvals_scope (scope_hash),
    KEY ix_phone_verification_approvals_expiry (expires_at)
) ENGINE=InnoDB;

CREATE TABLE customer_phone_verifications (
    customer_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    phone_hash BINARY(32) NOT NULL,
    CONSTRAINT fk_customer_phone_verifications_account FOREIGN KEY (customer_id)
        REFERENCES customer_accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;
