-- QR Giris / Cikis v10.1
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS student_qr_tokens (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_student_active_qr
  ON student_qr_tokens(student_id) WHERE active=1;
CREATE INDEX IF NOT EXISTS idx_qr_token ON student_qr_tokens(token);

CREATE TABLE IF NOT EXISTS access_events (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  method TEXT NOT NULL CHECK(method IN ('personal_qr','manual','dynamic_qr')),
  terminal_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  offline INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  processed_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_access_student_time
  ON access_events(student_id,occurred_at);
CREATE INDEX IF NOT EXISTS idx_access_time
  ON access_events(occurred_at);
