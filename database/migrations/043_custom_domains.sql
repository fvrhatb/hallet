CREATE TABLE business_custom_domains (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    business_id BIGINT UNSIGNED NOT NULL,
    hostname VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    verification_token CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    dns_status ENUM('pending','verified') NOT NULL DEFAULT 'pending',
    routing_status ENUM('pending','missing','ready') NOT NULL DEFAULT 'pending',
    https_status ENUM('pending','failed','ready') NOT NULL DEFAULT 'pending',
    verified_at_utc DATETIME(6) NULL,
    checked_at_utc DATETIME(6) NULL,
    revision INT UNSIGNED NOT NULL DEFAULT 1,
    UNIQUE KEY uq_business_custom_hostname (hostname),
    KEY ix_custom_domains_business (business_id,id),
    CONSTRAINT fk_custom_domains_business FOREIGN KEY (business_id) REFERENCES businesses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
