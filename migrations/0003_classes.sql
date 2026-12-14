-- Sınıf Yönetimi v5
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  term TEXT NOT NULL,
  teacher_id TEXT REFERENCES teachers(id),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','passive')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT,
  UNIQUE(name,term)
);

CREATE TABLE IF NOT EXISTS class_students (
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  assigned_by TEXT REFERENCES users(id),
  PRIMARY KEY(class_id,student_id)
);

CREATE INDEX IF NOT EXISTS idx_classes_teacher ON classes(teacher_id);
CREATE INDEX IF NOT EXISTS idx_classes_term_status ON classes(term,status);
CREATE INDEX IF NOT EXISTS idx_class_students_student ON class_students(student_id);
