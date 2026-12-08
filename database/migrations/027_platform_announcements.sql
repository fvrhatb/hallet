CREATE TABLE platform_announcements (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash BINARY(32) NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    audience ENUM('business','staff','customer') NOT NULL,
    target_mode ENUM('all','selected') NOT NULL,
    published_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    published_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    archived_at_utc DATETIME(6) NULL,
    archived_by VARCHAR(254) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    UNIQUE KEY uq_platform_announcement_request (request_id),
    KEY ix_platform_announcement_feed (audience,archived_at_utc,id),
    CONSTRAINT ck_platform_announcement_archive CHECK ((archived_at_utc IS NULL) = (archived_by IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE platform_announcement_businesses (
    announcement_id BIGINT UNSIGNED NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (announcement_id,business_id),
    KEY ix_platform_announcement_target (business_id,announcement_id),
    CONSTRAINT fk_platform_announcement_target_post FOREIGN KEY (announcement_id) REFERENCES platform_announcements (id) ON DELETE CASCADE,
    CONSTRAINT fk_platform_announcement_target_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
