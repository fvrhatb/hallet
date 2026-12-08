CREATE TABLE telegram_link_audiences (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    audience ENUM('owner','staff') NOT NULL,
    PRIMARY KEY (environment_scope,business_id,membership_id),
    CONSTRAINT fk_telegram_link_audience FOREIGN KEY (environment_scope,business_id,membership_id)
        REFERENCES telegram_links (environment_scope,business_id,membership_id) ON DELETE CASCADE
) ENGINE=InnoDB;
