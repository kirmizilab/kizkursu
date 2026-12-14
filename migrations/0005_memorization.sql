-- Hafızlık Takibi v7
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS memorization_progress (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  teacher_id TEXT REFERENCES teachers(id),
  entry_date TEXT NOT NULL,
  work_type TEXT NOT NULL CHECK(work_type IN ('new','repeat')),
  surah TEXT,
  juz INTEGER CHECK(juz IS NULL OR (juz BETWEEN 1 AND 30)),
  page_no INTEGER CHECK(page_no IS NULL OR page_no > 0),
  score INTEGER CHECK(score IS NULL OR (score BETWEEN 0 AND 100)),
  error_type TEXT,
  note TEXT,
  recorded_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_memorization_student_date ON memorization_progress(student_id,entry_date);
CREATE INDEX IF NOT EXISTS idx_memorization_class_date ON memorization_progress(class_id,entry_date);
