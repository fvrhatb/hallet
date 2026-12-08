CREATE TABLE business_covers (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    png MEDIUMBLOB NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    use_on_card TINYINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT fk_business_covers_business FOREIGN KEY (business_id)
        REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_business_covers_mode CHECK (use_on_card IN (0,1))
) ENGINE=InnoDB;
