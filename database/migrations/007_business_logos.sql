CREATE TABLE business_logos (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    png MEDIUMBLOB NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CONSTRAINT fk_business_logos_business FOREIGN KEY (business_id)
        REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB;
