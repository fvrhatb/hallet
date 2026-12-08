CREATE TABLE platform_account_bans (
    account_kind ENUM('customer', 'staff') NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    reason VARCHAR(300) NOT NULL,
    banned_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    banned_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    PRIMARY KEY (account_kind, account_id),
    CONSTRAINT ck_platform_account_bans_reason CHECK (CHAR_LENGTH(TRIM(reason)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_account_actions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    account_kind ENUM('customer', 'staff') NOT NULL,
    account_id BIGINT UNSIGNED NOT NULL,
    action ENUM('ban', 'unban') NOT NULL,
    reason VARCHAR(300) NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (id),
    KEY ix_platform_account_actions_account (account_kind, account_id, id),
    CONSTRAINT ck_platform_account_actions_reason CHECK (CHAR_LENGTH(TRIM(reason)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
