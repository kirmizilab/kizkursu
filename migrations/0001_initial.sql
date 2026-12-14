PRAGMA foreign_keys=ON;
CREATE TABLE roles(id INTEGER PRIMARY KEY AUTOINCREMENT,code TEXT NOT NULL UNIQUE,name TEXT NOT NULL);
INSERT INTO roles(code,name) VALUES('admin','Yönetici'),('teacher','Öğretmen'),('student','Öğrenci'),('security','Güvenlik');
CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,full_name TEXT NOT NULL,password_hash TEXT NOT NULL,password_salt TEXT NOT NULL,role_id INTEGER NOT NULL REFERENCES roles(id),active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE students(id TEXT PRIMARY KEY,user_id TEXT UNIQUE REFERENCES users(id),student_no TEXT NOT NULL UNIQUE,birth_date TEXT,phone TEXT,guardian_name TEXT,guardian_phone TEXT,address TEXT,notes TEXT,status TEXT NOT NULL DEFAULT 'active',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT);
CREATE TABLE audit_logs(id TEXT PRIMARY KEY,user_id TEXT,action TEXT NOT NULL,entity TEXT NOT NULL,entity_id TEXT,detail TEXT,ip TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
