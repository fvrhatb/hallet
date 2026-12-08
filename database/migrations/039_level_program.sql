CREATE TABLE level_program_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT UNSIGNED NOT NULL DEFAULT 0,
    revision INT UNSIGNED NOT NULL DEFAULT 0,
    business_rules JSON NOT NULL,
    staff_rules JSON NOT NULL,
    updated_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    updated_at_utc DATETIME(6) NULL,
    CONSTRAINT ck_level_program_singleton CHECK (id = 1),
    CONSTRAINT ck_level_program_enabled CHECK (enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE business_level_preferences (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT UNSIGNED NOT NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    updated_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    CONSTRAINT fk_level_preferences_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_level_preferences_enabled CHECK (enabled IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE level_point_adjustments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NULL,
    points_delta INT NOT NULL,
    reason VARCHAR(180) NOT NULL,
    actor_email VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    UNIQUE KEY uq_level_points_request (business_id,request_id),
    KEY ix_level_points_business (business_id,id),
    KEY ix_level_points_resource (business_id,resource_id),
    CONSTRAINT fk_level_points_business FOREIGN KEY (business_id) REFERENCES businesses (id),
    CONSTRAINT fk_level_points_resource FOREIGN KEY (business_id,resource_id) REFERENCES resources (business_id,id),
    CONSTRAINT ck_level_points_delta CHECK (points_delta BETWEEN -100000 AND 100000 AND points_delta <> 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
