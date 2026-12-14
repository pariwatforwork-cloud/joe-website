-- ใบสมัคร KENTO ACADEMY (ใบล่าสุดของแต่ละคน: ข้อมูลไว้เติมฟอร์มตอนแก้ + ไอดีข้อความในดิสไว้ดูผล)
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/007-kento-apply.sql
CREATE TABLE IF NOT EXISTS kento_apply (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL DEFAULT '{}',
  channel_id TEXT NOT NULL DEFAULT '', msg_id TEXT NOT NULL DEFAULT '');
