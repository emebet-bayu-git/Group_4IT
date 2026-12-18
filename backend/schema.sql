CREATE DATABASE IF NOT EXISTS school_sims_db;
USE school_sims_db;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  username VARCHAR(60) NULL,
  phone VARCHAR(40) NULL,
  employee_id VARCHAR(50) NULL,
  gender ENUM('Female', 'Male') NULL,
  school_id INT NULL,
  avatar_path VARCHAR(500) NULL,
  signature_url VARCHAR(500) NULL,
  password VARCHAR(255) NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  role ENUM(
    'Super Admin',
    'School Admin',
    'Registrar',
    'Headmaster',
    'Vice Principal',
    'Supervisor',
    'Teacher',
    'Student'
  ) NOT NULL,
  grade_level ENUM('Grade 9', 'Grade 10', 'Grade 11', 'Grade 12', 'N/A') DEFAULT 'N/A',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_users_username (username),
  UNIQUE KEY uq_users_school_employee_id (school_id, employee_id)
);

CREATE TABLE IF NOT EXISTS password_reset_otps (
  user_id INT NOT NULL PRIMARY KEY,
  otp_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME NOT NULL,
  attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  request_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  request_window_started_at DATETIME NOT NULL,
  last_requested_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_password_reset_otps_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS uploaded_files (
  storage_key VARCHAR(500) NOT NULL,
  mime_type VARCHAR(127) NOT NULL,
  original_name VARCHAR(255) NULL,
  content LONGBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (storage_key)
) ENGINE=InnoDB CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS student_records (
  user_id INT NOT NULL PRIMARY KEY,
  date_of_birth DATE NOT NULL,
  gender ENUM('Female', 'Male') NOT NULL,
  phone VARCHAR(40) NULL,
  guardian_name VARCHAR(150) NOT NULL,
  relationship VARCHAR(50) NOT NULL,
  guardian_phone VARCHAR(40) NOT NULL,
  guardian_email VARCHAR(100) NULL,
  address VARCHAR(1000) NOT NULL,
  section VARCHAR(30) NULL,
  academic_year VARCHAR(20) NOT NULL,
  photo_path VARCHAR(500) NULL,
  status ENUM('Active', 'Pending', 'Archived', 'Unassigned') NOT NULL DEFAULT 'Active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_student_records_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS `roles` (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(40) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS services (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(100) NOT NULL,
  title_en VARCHAR(150) NOT NULL,
  title_am VARCHAR(150) NOT NULL,
  summary_en VARCHAR(500) NOT NULL,
  summary_am VARCHAR(500) NOT NULL,
  category VARCHAR(80) NOT NULL,
  category_en VARCHAR(100) NOT NULL,
  category_am VARCHAR(100) NOT NULL,
  allowed_roles JSON NOT NULL,
  details_en JSON NOT NULL,
  details_am JSON NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_services_slug (slug),
  INDEX idx_services_public (is_active, sort_order, id),
  INDEX idx_services_category (is_active, category, sort_order)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS announcements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  event_date DATETIME NULL,
  published_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status ENUM('draft', 'published') NOT NULL DEFAULT 'draft',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_public_announcements (is_active, status, published_at, event_date)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS support_tickets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ticket_code CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  role_name VARCHAR(40) NOT NULL,
  school_name VARCHAR(150) NOT NULL,
  category VARCHAR(40) NOT NULL,
  subject VARCHAR(150) NOT NULL,
  message TEXT NOT NULL,
  status ENUM('open', 'in_progress', 'resolved') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_support_tickets_code (ticket_code),
  INDEX idx_support_tickets_created (created_at)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS contact_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(254) NOT NULL,
  phone VARCHAR(40) NULL,
  `role` VARCHAR(40) NULL,
  school_name_or_id VARCHAR(255) NULL,
  subject VARCHAR(150) NOT NULL,
  message TEXT NOT NULL,
  send_copy BOOLEAN NOT NULL DEFAULT FALSE,
  status ENUM('new', 'in_progress', 'resolved') NOT NULL DEFAULT 'new',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_contact_messages_created (created_at)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_tasks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  role ENUM(
    'Super Admin',
    'School Admin',
    'Registrar',
    'Headmaster',
    'Vice Principal',
    'Supervisor',
    'Teacher',
    'Student'
  ) NOT NULL,
  task_title VARCHAR(150) NOT NULL,
  task_description TEXT NOT NULL,
  action_route VARCHAR(100) NOT NULL,
  UNIQUE KEY unique_role_task (role, task_title)
);

INSERT IGNORE INTO role_tasks (role, task_title, task_description, action_route) VALUES
('Super Admin', 'System Configurations', 'Manage global secondary school settings and system health.', '/admin/config'),
('Super Admin', 'User Account Control', 'Create and manage credentials for School Admins & Headmasters.', '/admin/users'),
('School Admin', 'Manage Staff Accounts', 'Create, update, and manage Teacher & Registrar accounts.', '/school-admin/staff'),
('School Admin', 'Academic Calendar', 'Configure term dates and Grade 9-12 national exam schedules.', '/school-admin/calendar'),
('Registrar', 'Student Registration', 'Register new Grade 9-12 secondary school students.', '/registrar/enroll'),
('Registrar', 'Issue Transcripts', 'Generate official academic report cards and transcripts.', '/registrar/transcripts'),
('Headmaster', 'School Performance', 'Review school-wide academic statistics and department reports.', '/headmaster/performance'),
('Headmaster', 'Staff Evaluation', 'Oversee supervisor feedback and faculty discipline.', '/headmaster/evaluations'),
('Supervisor', 'Curriculum Inspection', 'Monitor Grade 9-12 teaching standards and syllabus completion.', '/supervisor/inspection'),
('Supervisor', 'Classroom Observation', 'Submit classroom evaluation reports for teachers.', '/supervisor/observations'),
('Teacher', 'Enter Student Grades', 'Submit mid-term and final examination scores.', '/teacher/grades'),
('Teacher', 'Daily Attendance', 'Take homeroom attendance for assigned secondary classes.', '/teacher/attendance'),
('Student', 'View Grade Report', 'Check Grade 9-12 subject scores, GPA, and term ranks.', '/student/grades'),
('Student', 'Class Schedule', 'View daily timetable and national exam preparation schedules.', '/student/schedule');

INSERT IGNORE INTO users (full_name, email, password, role, grade_level, must_change_password) VALUES
('Super Admin User', 'superadmin@school.edu.et', '$2a$10$orwtqq/L94apbA1GTuelQe/kMy7yp7/VMNWHJa0Kg9/m4TYMPFMDy', 'Super Admin', 'N/A', FALSE),
('Abebe Kebede (Student)', 'student@school.edu.et', '$2a$10$/KVbUs6uOzTF7GF8hFrdSeenW0677Z6j4qpZ3BKp1gyLNSB3IMMaK', 'Student', 'Grade 11', TRUE),
('Tewodros Kassahun (Teacher)', 'teacher@school.edu.et', '$2a$10$/KVbUs6uOzTF7GF8hFrdSeenW0677Z6j4qpZ3BKp1gyLNSB3IMMaK', 'Teacher', 'N/A', TRUE);
