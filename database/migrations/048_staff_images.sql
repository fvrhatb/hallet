CREATE TABLE staff_images (
    business_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    png MEDIUMBLOB NOT NULL,
    digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (business_id, resource_id),
    CONSTRAINT fk_staff_images_resource FOREIGN KEY (business_id, resource_id)
        REFERENCES resources (business_id, id) ON DELETE CASCADE
) ENGINE=InnoDB;
