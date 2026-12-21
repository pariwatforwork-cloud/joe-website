-- ยศในเกมของผู้เล่น (ปลั๊กอิน FrostLink ส่งมาตอนเข้าเซิร์ฟ/ยศเปลี่ยน) ใช้คิดราคาอัปเกรดยศในร้าน · ranks = ชื่อกลุ่ม LuckPerms คั่นด้วย ,
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/012-frost-ranks.sql
CREATE TABLE IF NOT EXISTS frost_ranks (uuid TEXT PRIMARY KEY, name TEXT NOT NULL, ranks TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
