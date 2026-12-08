CREATE TABLE platform_general_settings (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    platform_name VARCHAR(80) NOT NULL DEFAULT 'Hallet',
    platform_description VARCHAR(240) NOT NULL DEFAULT '',
    support_email VARCHAR(254) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
    maintenance_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0,
    maintenance_message VARCHAR(500) NOT NULL DEFAULT '',
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    updated_at_utc DATETIME(6) NULL,
    updated_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    CONSTRAINT ck_general_settings_maintenance CHECK (maintenance_enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
