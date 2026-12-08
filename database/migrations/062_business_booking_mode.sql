CREATE TABLE business_booking_modes (
    business_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    phone_only TINYINT UNSIGNED NOT NULL DEFAULT 0,
    phone VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
    CONSTRAINT fk_booking_mode_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE,
    CONSTRAINT ck_booking_mode_phone_only CHECK (phone_only IN (0,1)),
    CONSTRAINT ck_booking_mode_enabled_phone CHECK (phone_only = 0 OR phone IS NOT NULL),
    CONSTRAINT ck_booking_mode_phone CHECK (phone IS NULL OR phone REGEXP '^[+]90[2-58][0-9]{9}$')
) ENGINE=InnoDB;
