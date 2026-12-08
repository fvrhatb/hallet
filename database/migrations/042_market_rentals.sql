CREATE TABLE market_timed_products (
    product_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
    preset_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NULL,
    duration_mode ENUM('week','month') NOT NULL,
    scheduled_start TINYINT UNSIGNED NOT NULL,
    looks JSON NOT NULL,
    UNIQUE KEY uq_market_timed_preset (preset_key),
    CONSTRAINT fk_market_timed_product FOREIGN KEY (product_id) REFERENCES market_products (id),
    CONSTRAINT ck_market_timed_settings CHECK (
        scheduled_start IN (0,1) AND JSON_TYPE(looks)='ARRAY' AND JSON_LENGTH(looks) BETWEEN 1 AND 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE market_rental_periods (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    product_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(80) NOT NULL,
    description VARCHAR(240) NOT NULL,
    price INT UNSIGNED NOT NULL,
    starts_at_utc DATETIME(6) NOT NULL,
    ends_at_utc DATETIME(6) NOT NULL,
    looks JSON NOT NULL,
    look_index TINYINT UNSIGNED NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    UNIQUE KEY uq_market_rental_request (business_id,request_id),
    KEY ix_market_rental_business_window (business_id,ends_at_utc,starts_at_utc),
    CONSTRAINT fk_market_rental_wallet FOREIGN KEY (business_id) REFERENCES market_wallets (business_id),
    CONSTRAINT fk_market_rental_product FOREIGN KEY (product_id) REFERENCES market_timed_products (product_id),
    CONSTRAINT ck_market_rental_period CHECK (starts_at_utc < ends_at_utc AND price BETWEEN 1 AND 1000000),
    CONSTRAINT ck_market_rental_looks CHECK (
        JSON_TYPE(looks)='ARRAY' AND JSON_LENGTH(looks) BETWEEN 1 AND 3 AND look_index < JSON_LENGTH(looks))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
