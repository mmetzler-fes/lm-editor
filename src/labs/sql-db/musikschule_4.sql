-- Musikschule: Lehrkräfte, Kurse, Schüler, Anmeldungen (MySQL/MariaDB)
CREATE DATABASE IF NOT EXISTS musikschule CHARACTER SET utf8mb4 COLLATE utf8mb4_german2_ci;
USE musikschule;

CREATE TABLE lehrer (
  lehrer_id  INT PRIMARY KEY,
  vorname    VARCHAR(30) NOT NULL,
  nachname   VARCHAR(30) NOT NULL,
  instrument VARCHAR(30)
);

CREATE TABLE kurs (
  kurs_id     INT PRIMARY KEY,
  bezeichnung VARCHAR(40) NOT NULL,
  gebuehr     DECIMAL(6,2) NOT NULL,
  wochentag   VARCHAR(15),
  lehrer_id   INT,
  FOREIGN KEY (lehrer_id) REFERENCES lehrer(lehrer_id)
);

CREATE TABLE schueler (
  schueler_id INT PRIMARY KEY,
  vorname     VARCHAR(30) NOT NULL,
  nachname    VARCHAR(30) NOT NULL,
  ort         VARCHAR(30),
  geburtsjahr INT
);

CREATE TABLE anmeldung (
  anmelde_id  INT PRIMARY KEY,
  datum       DATE,
  schueler_id INT,
  kurs_id     INT,
  FOREIGN KEY (schueler_id) REFERENCES schueler(schueler_id),
  FOREIGN KEY (kurs_id) REFERENCES kurs(kurs_id)
);

INSERT INTO lehrer VALUES
(1,'Anna','Berger','Klavier'),
(2,'Tobias','Kern','Gitarre'),
(3,'Lena','Vogt','Geige'),
(4,'Markus','Haas','Schlagzeug');

INSERT INTO kurs VALUES
(101,'Klavier Anfänger',45.00,'Montag',1),
(102,'Klavier Fortgeschritten',55.00,'Mittwoch',1),
(103,'Gitarre Anfänger',40.00,'Dienstag',2),
(104,'E-Gitarre',50.00,'Donnerstag',2),
(105,'Geige Anfänger',48.00,'Montag',3),
(106,'Schlagzeug',60.00,'Freitag',4);

INSERT INTO schueler VALUES
(1,'Mia','Schmidt','Ulm',2010),
(2,'Jonas','Weber','Neu-Ulm',2008),
(3,'Lea','Fischer','Ulm',2012),
(4,'Paul','Wagner','Blaubeuren',2009),
(5,'Emma','Becker','Ulm',2011),
(6,'Ben','Hoffmann','Neu-Ulm',2007),
(7,'Sophie','Schulz','Ehingen',2013),
(8,'Noah','Koch','Ulm',2008);

INSERT INTO anmeldung VALUES
(1,'2025-09-01',1,101),
(2,'2025-09-15',1,105),
(3,'2025-09-01',2,104),
(4,'2025-10-01',3,101),
(5,'2025-09-01',4,103),
(6,'2025-11-03',4,106),
(7,'2025-09-08',5,102),
(8,'2025-09-01',6,106),
(9,'2025-10-06',6,104),
(10,'2025-09-22',7,105),
(11,'2025-09-01',8,103),
(12,'2026-01-12',2,106);
