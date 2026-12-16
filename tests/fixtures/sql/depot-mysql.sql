# Tram depot (MySQL flavour). Written for the tests of Uml4Agent.
DROP TABLE IF EXISTS `tram`;
CREATE TABLE `depot` (
  `id` int unsigned NOT NULL AUTO_INCREMENT,
  `city name` varchar(60) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'shown on the sign, e.g. ''North''',
  `opened` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `depot_city_uq` (`city name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='where trams sleep';

CREATE TABLE `tram` (
  `plate` varchar(12) NOT NULL,
  `depot_id` int unsigned NOT NULL,
  `seats` smallint DEFAULT 40,
  `order` int DEFAULT NULL,
  PRIMARY KEY (`plate`),
  KEY `tram_depot_idx` (`depot_id`),
  CONSTRAINT `tram_depot_fk` FOREIGN KEY (`depot_id`) REFERENCES `depot` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE driver (
  id INT NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL
);

-- which driver may drive which tram: many to many, a table of its own
CREATE TABLE driver_tram (
  driver_id INT NOT NULL,
  tram_plate VARCHAR(12) NOT NULL,
  since DATE,
  PRIMARY KEY (driver_id, tram_plate),
  FOREIGN KEY (driver_id) REFERENCES driver (id),
  FOREIGN KEY (tram_plate) REFERENCES tram (plate)
);
