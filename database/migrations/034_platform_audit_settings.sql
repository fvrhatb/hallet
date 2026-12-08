CREATE TABLE platform_settings_audit (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    source_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    action ENUM('plan.updated','integration.enabled','integration.disabled','integration.tested') NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    target_label VARCHAR(160) NOT NULL,
    reason VARCHAR(300) NULL,
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL,
    KEY ix_platform_settings_audit_source (source_key,id),
    KEY ix_platform_settings_audit_date (created_at_utc,id),
    KEY ix_platform_settings_audit_actor (actor_email,created_at_utc,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
