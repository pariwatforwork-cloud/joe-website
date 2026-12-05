-- ประวัติหลังบ้าน รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/006-admin-log.sql
CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
