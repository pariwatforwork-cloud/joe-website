-- คำขอเอาช่องยูทูปมาลงเว็บ (รอแอดมินอนุมัติ) รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/003-applications.sql
CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY, data TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '', avatar_mime TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL, user_name TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
