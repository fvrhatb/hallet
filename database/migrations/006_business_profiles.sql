-- A missing profile uses the legacy defaults. NULL values in a saved profile clear those fields.
CREATE TABLE business_profiles (
    business_id BIGINT UNSIGNED NOT NULL,
    phone VARCHAR(40) NULL,
    address VARCHAR(500) NULL,
    PRIMARY KEY (business_id),
    CONSTRAINT fk_business_profiles_business FOREIGN KEY (business_id) REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
