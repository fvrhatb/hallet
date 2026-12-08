CREATE TABLE customer_accounts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    password_hash VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    first_name VARCHAR(160) NULL,
    last_name VARCHAR(160) NULL,
    phone_e164 VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (id),
    UNIQUE KEY uq_customer_accounts_email (email),
    UNIQUE KEY uq_customer_accounts_google_sub (google_sub),
    CONSTRAINT ck_customer_accounts_credential CHECK (password_hash IS NOT NULL OR google_sub IS NOT NULL),
    CONSTRAINT ck_customer_accounts_name CHECK (CHAR_LENGTH(CONCAT_WS(' ',first_name,last_name)) <= 160),
    CONSTRAINT ck_customer_accounts_phone CHECK (phone_e164 IS NULL OR phone_e164 REGEXP '^[+][1-9][0-9]{6,14}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE customer_sessions (
    token_hash BINARY(32) NOT NULL PRIMARY KEY,
    customer_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_customer_sessions_expiry (expires_at),
    CONSTRAINT fk_customer_sessions_account FOREIGN KEY (customer_id) REFERENCES customer_accounts (id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE customer_email_challenges (
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    nonce BINARY(16) NULL,
    code_hash BINARY(32) NULL,
    expires_at DATETIME(6) NULL,
    sent_at DATETIME(6) NULL,
    window_start DATETIME(6) NULL,
    send_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT ck_customer_email_challenges_limits CHECK (attempts <= 5 AND send_count <= 5)
) ENGINE=InnoDB;
