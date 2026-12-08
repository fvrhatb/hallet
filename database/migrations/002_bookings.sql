CREATE TABLE appointments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NULL,
    source ENUM('web', 'phone', 'whatsapp', 'walk_in') NOT NULL,
    status ENUM('pending', 'confirmed', 'completed', 'cancelled', 'no_show') NOT NULL DEFAULT 'confirmed',
    version INT UNSIGNED NOT NULL DEFAULT 1,
    idempotency_key VARBINARY(128) NOT NULL,
    request_hash BINARY(32) NOT NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (id),
    UNIQUE KEY uq_appointments_branch_id (business_id, branch_id, id),
    UNIQUE KEY uq_appointments_request (business_id, idempotency_key),
    KEY ix_appointments_calendar (business_id, branch_id, starts_at_utc),
    KEY ix_appointments_customer (business_id, customer_id, starts_at_utc),
    CONSTRAINT fk_appointments_branch FOREIGN KEY (business_id, branch_id)
        REFERENCES branches (business_id, id),
    CONSTRAINT fk_appointments_customer FOREIGN KEY (business_id, customer_id)
        REFERENCES customers (business_id, id),
    CONSTRAINT ck_appointments_customer CHECK (customer_id IS NOT NULL OR source = 'walk_in'),
    CONSTRAINT ck_appointments_request CHECK (OCTET_LENGTH(idempotency_key) > 0),
    CONSTRAINT ck_appointments_version CHECK (version > 0),
    CONSTRAINT ck_appointments_times CHECK (starts_at_utc < ends_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE appointment_items (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    offering_id BIGINT UNSIGNED NOT NULL,
    position SMALLINT UNSIGNED NOT NULL,
    service_name VARCHAR(160) NOT NULL,
    duration_minutes SMALLINT UNSIGNED NOT NULL,
    buffer_before_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    buffer_after_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    price_mode ENUM('fixed', 'from', 'quote') NOT NULL,
    price_amount DECIMAL(12,2) NULL,
    price_note VARCHAR(500) NULL,
    currency_code CHAR(3) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'TRY',
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_appointment_items_position (business_id, branch_id, appointment_id, position),
    UNIQUE KEY uq_appointment_items_offering (business_id, branch_id, appointment_id, id, offering_id),
    CONSTRAINT fk_appointment_items_appointment FOREIGN KEY (business_id, branch_id, appointment_id)
        REFERENCES appointments (business_id, branch_id, id),
    CONSTRAINT fk_appointment_items_offering FOREIGN KEY (business_id, branch_id, offering_id)
        REFERENCES offerings (business_id, branch_id, id),
    CONSTRAINT ck_appointment_items_name CHECK (CHAR_LENGTH(TRIM(service_name)) > 0),
    CONSTRAINT ck_appointment_items_position CHECK (position > 0),
    CONSTRAINT ck_appointment_items_duration CHECK (duration_minutes > 0),
    CONSTRAINT ck_appointment_items_times CHECK (starts_at_utc < ends_at_utc),
    CONSTRAINT ck_appointment_items_price CHECK (
        (price_mode IN ('fixed', 'from') AND price_amount IS NOT NULL AND price_amount >= 0)
        OR (price_mode = 'quote' AND price_amount IS NULL)
    ),
    CONSTRAINT ck_appointment_items_currency CHECK (currency_code REGEXP '^[A-Z]{3}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- İptal sonrasında da hizmeti hangi personel veya ekipmanın üstlendiği görülebilir.
CREATE TABLE appointment_item_resources (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    item_id BIGINT UNSIGNED NOT NULL,
    offering_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (business_id, branch_id, appointment_id, item_id, resource_id, starts_at_utc, ends_at_utc),
    CONSTRAINT fk_item_resources_item FOREIGN KEY (business_id, branch_id, appointment_id, item_id, offering_id)
        REFERENCES appointment_items (business_id, branch_id, appointment_id, id, offering_id),
    CONSTRAINT fk_item_resources_eligibility FOREIGN KEY (business_id, branch_id, offering_id, resource_id)
        REFERENCES offering_resources (business_id, branch_id, offering_id, resource_id),
    CONSTRAINT ck_item_resources_times CHECK (starts_at_utc < ends_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Aktif randevu, mola ve izin aynı kaynağın tüm şubelerdeki takvimini kapatır.
CREATE TABLE resource_occupancies (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    resource_id BIGINT UNSIGNED NOT NULL,
    occupancy_kind ENUM('appointment', 'time_off') NOT NULL,
    appointment_id BIGINT UNSIGNED NULL,
    item_id BIGINT UNSIGNED NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    PERIOD FOR occupied_period (starts_at_utc, ends_at_utc),
    PRIMARY KEY (id),
    UNIQUE KEY uq_resource_occupancies_period (business_id, resource_id, occupied_period WITHOUT OVERLAPS),
    KEY ix_resource_occupancies_branch (business_id, branch_id, resource_id, starts_at_utc),
    CONSTRAINT fk_occupancies_branch_resource FOREIGN KEY (business_id, branch_id, resource_id)
        REFERENCES branch_resources (business_id, branch_id, resource_id),
    CONSTRAINT fk_occupancies_assignment FOREIGN KEY
        (business_id, branch_id, appointment_id, item_id, resource_id, starts_at_utc, ends_at_utc)
        REFERENCES appointment_item_resources
        (business_id, branch_id, appointment_id, item_id, resource_id, starts_at_utc, ends_at_utc),
    CONSTRAINT ck_occupancies_kind CHECK (
        (occupancy_kind = 'appointment' AND appointment_id IS NOT NULL AND item_id IS NOT NULL)
        OR (occupancy_kind = 'time_off' AND appointment_id IS NULL AND item_id IS NULL)
    )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE appointment_events (
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    appointment_version INT UNSIGNED NOT NULL,
    event_type ENUM('created', 'rescheduled', 'status_changed') NOT NULL,
    status ENUM('pending', 'confirmed', 'completed', 'cancelled', 'no_show') NOT NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    actor_kind ENUM('customer', 'member', 'system') NOT NULL,
    actor_membership_id BIGINT UNSIGNED NULL,
    occurred_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    PRIMARY KEY (business_id, branch_id, appointment_id, appointment_version),
    CONSTRAINT fk_appointment_events_appointment FOREIGN KEY (business_id, branch_id, appointment_id)
        REFERENCES appointments (business_id, branch_id, id),
    CONSTRAINT fk_appointment_events_actor FOREIGN KEY (business_id, actor_membership_id)
        REFERENCES memberships (business_id, id),
    CONSTRAINT ck_appointment_events_version CHECK (
        (event_type = 'created' AND appointment_version = 1)
        OR (event_type IN ('rescheduled', 'status_changed') AND appointment_version > 1)
    ),
    CONSTRAINT ck_appointment_events_actor CHECK (
        (actor_kind = 'member' AND actor_membership_id IS NOT NULL)
        OR (actor_kind IN ('customer', 'system') AND actor_membership_id IS NULL)
    ),
    CONSTRAINT ck_appointment_events_times CHECK (starts_at_utc < ends_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

-- Sağlayıcıya gönderirken kalıcı iş kimliği aynı mesajın tekrar denemelerinde kullanılır.
CREATE TABLE reminder_outbox (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    business_id BIGINT UNSIGNED NOT NULL,
    branch_id BIGINT UNSIGNED NOT NULL,
    appointment_id BIGINT UNSIGNED NOT NULL,
    appointment_version INT UNSIGNED NOT NULL,
    reminder_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    channel ENUM('sms', 'whatsapp') NOT NULL,
    status ENUM('pending', 'processing', 'sent', 'delivered', 'unknown', 'failed', 'cancelled') NOT NULL DEFAULT 'pending',
    available_at_utc DATETIME(6) NOT NULL,
    attempts INT UNSIGNED NOT NULL DEFAULT 0,
    lease_token BINARY(16) NULL,
    lease_until_utc DATETIME(6) NULL,
    provider_message_id VARBINARY(160) NULL,
    last_error_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at_utc DATETIME(6) NOT NULL DEFAULT (UTC_TIMESTAMP(6)),
    sent_at_utc DATETIME(6) NULL,
    delivered_at_utc DATETIME(6) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_reminders_event (business_id, branch_id, appointment_id, appointment_version, reminder_key, channel),
    KEY ix_reminders_due (status, available_at_utc, id),
    KEY ix_reminders_lease (status, lease_until_utc, id),
    CONSTRAINT fk_reminders_event FOREIGN KEY (business_id, branch_id, appointment_id, appointment_version)
        REFERENCES appointment_events (business_id, branch_id, appointment_id, appointment_version),
    CONSTRAINT ck_reminders_key CHECK (CHAR_LENGTH(TRIM(reminder_key)) > 0),
    CONSTRAINT ck_reminders_lease CHECK (
        (status = 'processing' AND lease_token IS NOT NULL AND lease_until_utc IS NOT NULL)
        OR (status <> 'processing' AND lease_token IS NULL AND lease_until_utc IS NULL)
    ),
    CONSTRAINT ck_reminders_delivered CHECK (
        (status = 'delivered' AND sent_at_utc IS NOT NULL AND delivered_at_utc IS NOT NULL AND delivered_at_utc >= sent_at_utc)
        OR (status <> 'delivered' AND delivered_at_utc IS NULL)
    ),
    CONSTRAINT ck_reminders_sent CHECK (status <> 'sent' OR sent_at_utc IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
