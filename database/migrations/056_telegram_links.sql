CREATE TABLE telegram_links (
    environment_scope VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    business_id BIGINT UNSIGNED NOT NULL,
    membership_id BIGINT UNSIGNED NOT NULL,
    chat_id BIGINT UNSIGNED NOT NULL,
    linked_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (environment_scope,business_id,membership_id),
    KEY ix_telegram_chat (environment_scope,chat_id),
    CONSTRAINT fk_telegram_link_member FOREIGN KEY (business_id,membership_id) REFERENCES memberships (business_id,id) ON DELETE CASCADE
) ENGINE=InnoDB;
