CREATE TABLE platform_badge_overrides (
    business_id BIGINT UNSIGNED NOT NULL,
    badge_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    state ENUM('granted','revoked') NOT NULL,
    reason VARCHAR(160) NOT NULL,
    PRIMARY KEY (business_id,badge_code),
    CONSTRAINT fk_platform_badge_override_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_badge_actions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    badge_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    action ENUM('grant','revoke') NOT NULL,
    reason VARCHAR(160) NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    KEY ix_platform_badge_business_history (business_id,id),
    CONSTRAINT fk_platform_badge_action_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
