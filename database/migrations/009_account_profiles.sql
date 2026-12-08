CREATE TABLE user_accounts (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    display_name VARCHAR(160) NULL,
    avatar_png MEDIUMBLOB NULL,
    google_email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NULL,
    google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
    UNIQUE KEY uq_user_accounts_google_email (google_email),
    UNIQUE KEY uq_user_accounts_google_sub (google_sub),
    CONSTRAINT fk_user_accounts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT ck_user_accounts_google_sub CHECK (google_sub IS NULL OR google_email IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE user_google_challenges (
    user_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    nonce BINARY(16) NOT NULL,
    code_hash BINARY(32) NULL,
    expires_at DATETIME(6) NOT NULL,
    sent_at DATETIME(6) NOT NULL,
    window_start DATETIME(6) NOT NULL,
    send_count TINYINT UNSIGNED NOT NULL,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT fk_user_google_challenges_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT ck_user_google_challenges_limits CHECK (attempts <= 5 AND send_count BETWEEN 1 AND 5)
) ENGINE=InnoDB;

CREATE TABLE google_signin_handoffs (
    token_hash BINARY(32) NOT NULL PRIMARY KEY,
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    google_sub VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    slug VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    panel VARCHAR(5) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    KEY ix_google_signin_handoffs_expiry (expires_at),
    CONSTRAINT ck_google_signin_handoffs_panel CHECK (panel IN ('staff','owner'))
) ENGINE=InnoDB;
