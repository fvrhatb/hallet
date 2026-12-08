CREATE TABLE business_badge_grants (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    badge_months TINYINT UNSIGNED NOT NULL,
    reason VARCHAR(160) NOT NULL,
    granted_at DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    CONSTRAINT fk_business_badge_grant_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_business_badge_grant_level CHECK (badge_months IN (2,4,6,8,12)),
    CONSTRAINT ck_business_badge_grant_reason CHECK (CHAR_LENGTH(TRIM(reason)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
