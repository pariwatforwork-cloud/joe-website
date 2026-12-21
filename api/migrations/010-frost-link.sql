-- ล็อกอินเว็บ FROST ด้วยบัญชีมายคราฟ: เว็บขอโค้ด 6 หลัก → ผู้เล่นพิมพ์ /web <โค้ด> ในเกม (ปลั๊กอิน FrostLink ส่งมายืนยัน)
-- → หน้าเว็บที่รออยู่ได้ session ของ "mc:<uuid>" ไป (รับได้ครั้งเดียว แล้วแถวนี้ถูกลบ) / โค้ดหมดอายุใน 5 นาที
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/010-frost-link.sql
CREATE TABLE IF NOT EXISTS frost_links (code TEXT PRIMARY KEY, poll TEXT NOT NULL UNIQUE, at INTEGER NOT NULL,
  uuid TEXT, name TEXT, session TEXT);
