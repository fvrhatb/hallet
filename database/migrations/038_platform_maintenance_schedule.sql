CREATE TABLE platform_maintenance_schedule (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    CONSTRAINT fk_maintenance_schedule_scope FOREIGN KEY (environment_scope)
        REFERENCES platform_general_settings (environment_scope) ON DELETE CASCADE,
    CONSTRAINT ck_maintenance_schedule_window CHECK (ends_at_utc > starts_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
