-- An opt-in applies to the exact number supplied for this appointment.
CREATE TABLE appointment_notification_preferences (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    phone_e164 VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    opted_in_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (business_id, branch_id, appointment_id),
    CONSTRAINT fk_notification_preferences_appointment FOREIGN KEY (business_id, branch_id, appointment_id)
        REFERENCES appointments (business_id, branch_id, id) ON DELETE CASCADE,
    CONSTRAINT ck_notification_preferences_phone CHECK (phone_e164 REGEXP '^[+][1-9][0-9]{6,14}$')
) ENGINE=InnoDB;
