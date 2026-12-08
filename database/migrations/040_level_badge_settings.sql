CREATE TABLE level_badge_settings (
    program_id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    overrides_json JSON NOT NULL,
    CONSTRAINT fk_level_badge_program FOREIGN KEY (program_id) REFERENCES level_program_settings (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
