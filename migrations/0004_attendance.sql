-- Yoklama Yönetimi v6
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS lesson_attendance (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  attendance_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present','absent','late','excused','leave')),
  recorded_by TEXT NOT NULL REFERENCES users(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(class_id,student_id,attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_attendance_class_date
  ON lesson_attendance(class_id,attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_student_date
  ON lesson_attendance(student_id,attendance_date);
