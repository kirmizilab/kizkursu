-- Ilk giriste zorunlu parola degisikligi v15.3
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
