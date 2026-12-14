-- Vakif web sitesi basvurulari v15
CREATE TABLE IF NOT EXISTS public_applications (
  id TEXT PRIMARY KEY,
  program TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  age_group TEXT,
  message TEXT,
  consent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','registered','closed')),
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_public_applications_created ON public_applications(created_at);
CREATE INDEX IF NOT EXISTS idx_public_applications_ip ON public_applications(ip,created_at);
