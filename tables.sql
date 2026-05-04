-- LifeBank System — Database Tables
-- Run with: Get-Content tables.sql | mysql -u root -p lifebank_system

CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  employee_id   VARCHAR(50) UNIQUE NOT NULL,
  full_name     VARCHAR(100) NOT NULL,
  password      VARCHAR(255) NOT NULL DEFAULT '1234',
  role          VARCHAR(50) NOT NULL DEFAULT 'staff',
  role_level    INT NOT NULL DEFAULT 1,
  designation   VARCHAR(100),
  group_name    VARCHAR(100),
  division      VARCHAR(100),
  base_office   VARCHAR(100),
  section_type  VARCHAR(100),
  section_role  VARCHAR(100),
  supervisor_id VARCHAR(50),
  email         VARCHAR(100),
  status        VARCHAR(20) DEFAULT 'Active',
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  entry_id            VARCHAR(100) UNIQUE,
  emp_id              VARCHAR(50) NOT NULL,
  emp_name            VARCHAR(100),
  status              VARCHAR(50) DEFAULT 'Draft',
  part_c_phase        INT DEFAULT 0,
  key_accomplishments TEXT,
  challenges          TEXT,
  learnings           TEXT,
  next_period_goals   TEXT,
  supervisor_review   TEXT,
  supervisor_notes    TEXT,
  reviewed_by         VARCHAR(100),
  reviewed_by_id      VARCHAR(50),
  submitted_at        DATETIME,
  created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS infractions (
  id                       INT AUTO_INCREMENT PRIMARY KEY,
  filed_by_id              VARCHAR(50),
  filed_by_name            VARCHAR(100),
  employee_id              VARCHAR(50),
  employee_name            VARCHAR(100),
  designation              VARCHAR(100),
  division                 VARCHAR(100),
  infraction_type          VARCHAR(100),
  severity                 VARCHAR(50),
  incident_date            VARCHAR(50),
  description              TEXT,
  evidence                 TEXT,
  status                   VARCHAR(50) DEFAULT 'Filed',
  staff_acknowledged       VARCHAR(10) DEFAULT 'No',
  acknowledged_at          DATETIME,
  staff_explanation        TEXT,
  explanation_submitted_at DATETIME,
  supervisor_review        TEXT,
  supervisor_notes         TEXT,
  reviewed_by              VARCHAR(100),
  reviewed_by_id           VARCHAR(50),
  reviewed_at              DATETIME,
  forward_to_staff         TINYINT DEFAULT 0,
  staff_notified           TINYINT DEFAULT 0,
  created_at               DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        INT AUTO_INCREMENT PRIMARY KEY,
  action    VARCHAR(100),
  target    VARCHAR(100),
  actor     VARCHAR(50),
  details   TEXT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS dropdowns (
  id       INT AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(50) NOT NULL,
  value    VARCHAR(100) NOT NULL
);
