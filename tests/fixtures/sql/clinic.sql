-- Clinic bookings (PostgreSQL flavour). Written for the tests of Uml4Agent.
SET search_path TO clinic;

CREATE TABLE clinic.department (
    code        char(4) PRIMARY KEY,
    name        varchar(80) NOT NULL UNIQUE,
    opened_on   date DEFAULT CURRENT_DATE
);

/* A doctor may be supervised by another doctor:
   the table refers to itself. */
CREATE TABLE IF NOT EXISTS clinic.doctor (
    id              integer GENERATED ALWAYS AS IDENTITY,
    department_code char(4) NOT NULL REFERENCES clinic.department (code) ON DELETE RESTRICT,
    full_name       character varying(120) NOT NULL,
    supervisor_id   integer,
    hired_at        timestamp with time zone NOT NULL DEFAULT now(),
    fee             numeric(10, 2) DEFAULT 0.00 CHECK (fee >= 0),
    CONSTRAINT doctor_pk PRIMARY KEY (id),
    CONSTRAINT doctor_supervisor_fk FOREIGN KEY (supervisor_id) REFERENCES clinic.doctor (id)
);

CREATE TABLE "patient" (
    "id"        bigint NOT NULL,
    "full name" text NOT NULL,
    phone       varchar(20),
    tags        text[] DEFAULT '{}'::text[],
    PRIMARY KEY ("id")
);

-- one record per patient at most: the key is unique
CREATE TABLE insurance_record (
    patient_id  bigint NOT NULL UNIQUE,
    insurer     varchar(60) NOT NULL,
    valid_until date
);

CREATE TABLE appointment (
    doctor_id   integer NOT NULL,
    slot        timestamp NOT NULL,
    patient_id  bigint,
    room        varchar(10) DEFAULT 'A-1',
    note        text DEFAULT 'none; see chart',
    PRIMARY KEY (doctor_id, slot),
    UNIQUE (slot, room)
);

CREATE TABLE prescription_line (
    doctor_id   integer NOT NULL,
    slot        timestamp NOT NULL,
    line_no     smallint NOT NULL,
    medicine    varchar(80) NOT NULL,
    PRIMARY KEY (doctor_id, slot, line_no),
    FOREIGN KEY (doctor_id, slot) REFERENCES appointment (doctor_id, slot) ON DELETE CASCADE
);

ALTER TABLE ONLY appointment
    ADD CONSTRAINT appointment_doctor_fk FOREIGN KEY (doctor_id) REFERENCES clinic.doctor (id),
    ADD CONSTRAINT appointment_patient_fk FOREIGN KEY (patient_id) REFERENCES patient;
ALTER TABLE insurance_record ADD FOREIGN KEY (patient_id) REFERENCES patient (id);
ALTER TABLE insurance_record ADD COLUMN policy_no varchar(30) NOT NULL;
ALTER TABLE patient OWNER TO clinic_admin;

CREATE INDEX appointment_patient_idx ON appointment (patient_id);
CREATE VIEW busy_doctor AS SELECT doctor_id, count(*) FROM appointment GROUP BY doctor_id;
INSERT INTO department (code, name) VALUES ('CARD', 'Cardiology; ward 3'), ('DERM', 'Dermatology');
INSERT INTO department (code, name) VALUES ('NEUR', 'Neurology');

CREATE FUNCTION touch() RETURNS trigger AS $body$
BEGIN
    NEW.hired_at := now(); -- a semicolon inside a function body ends nothing
    RETURN NEW;
END;
$body$ LANGUAGE plpgsql;

CREATE TABLE visit_log AS SELECT * FROM appointment;
ALTER TABLE missing_table ADD FOREIGN KEY (x) REFERENCES patient (id);
CREATE TABLE referral (
    id          integer PRIMARY KEY,
    to_clinic   integer REFERENCES partner_clinic (id)
);
