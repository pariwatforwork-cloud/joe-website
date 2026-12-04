-- โฆษณาร้านที่ส่งผ่านเว็บ รอแอดมินอนุมัติ รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/004-shops.sql
CREATE TABLE IF NOT EXISTS shop_requests (id TEXT PRIMARY KEY, data TEXT NOT NULL, image TEXT NOT NULL, image_mime TEXT NOT NULL,
  user_id TEXT NOT NULL, user_name TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
