CREATE TABLE business_email_challenges (
    email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    nonce BINARY(16) NULL,
    code_hash BINARY(32) NULL,
    expires_at DATETIME(6) NULL,
    sent_at DATETIME(6) NULL,
    window_start DATETIME(6) NULL,
    send_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT ck_business_email_challenge_limits CHECK (attempts <= 5 AND send_count <= 5)
) ENGINE=InnoDB;

CREATE TABLE business_plan_selections (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    plan_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    billing_period VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    amount_minor INT UNSIGNED NOT NULL,
    currency CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    CONSTRAINT fk_business_plan_selection_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_business_plan_selection_period CHECK (billing_period IN ('monthly', 'yearly')),
    CONSTRAINT ck_business_plan_selection_amount CHECK (amount_minor > 0)
) ENGINE=InnoDB;
