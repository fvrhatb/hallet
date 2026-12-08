CREATE TABLE platform_audit_diffs (
    source VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    event_key VARCHAR(75) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    changes_json JSON NOT NULL,
    PRIMARY KEY (source,event_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
