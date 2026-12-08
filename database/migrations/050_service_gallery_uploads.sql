CREATE TABLE service_gallery_uploads (
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    photo_id BIGINT UNSIGNED NULL,
    PRIMARY KEY (request_id),
    CONSTRAINT fk_service_gallery_upload_photo FOREIGN KEY (photo_id) REFERENCES service_gallery_photos (id) ON DELETE CASCADE
) ENGINE=InnoDB;
