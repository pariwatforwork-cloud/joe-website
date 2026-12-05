-- ฐานข้อมูล D1 ของ API หัวใจ/ยอดเข้าชม (รันซ้ำได้ ไม่ลบข้อมูลเดิม)
CREATE TABLE IF NOT EXISTS likes (src TEXT NOT NULL, voter TEXT NOT NULL, at INTEGER, PRIMARY KEY (src, voter));
CREATE INDEX IF NOT EXISTS likes_voter ON likes (voter);
CREATE TABLE IF NOT EXISTS likecount (src TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS views (day TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY (day, visitor));
CREATE TABLE IF NOT EXISTS stats (key TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, n INTEGER NOT NULL, hour INTEGER NOT NULL);
-- แฟนอาร์ตที่คนส่งผ่านเว็บ รอแอดมินอนุมัติ (รูปเก็บเป็น base64 จนกว่าจะอนุมัติ/ปฏิเสธ แล้วลบทิ้ง)
CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, gallery TEXT NOT NULL, artist TEXT NOT NULL, mime TEXT NOT NULL, data TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS uploads_ip ON uploads (ip, at);
-- ล็อกอินด้วย Discord: เก็บแฮชของ session token (ไม่เก็บ token จริง) + state กันคนปลอมลิงก์ล็อกอิน
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, avatar TEXT NOT NULL, at INTEGER NOT NULL, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_state (state TEXT PRIMARY KEY, ret TEXT NOT NULL, at INTEGER NOT NULL);
-- คำขอเอาช่องยูทูปมาลงเว็บ (รอแอดมินอนุมัติ) รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/003-applications.sql
CREATE TABLE IF NOT EXISTS applications (id TEXT PRIMARY KEY, data TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '', avatar_mime TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL, user_name TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shop_requests (id TEXT PRIMARY KEY, data TEXT NOT NULL, image TEXT NOT NULL, image_mime TEXT NOT NULL,
  user_id TEXT NOT NULL, user_name TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL, shop_id TEXT);
-- รูปโฆษณาร้าน (สูงสุด 5 รูป/คำขอ) + ใครเป็นเจ้าของร้าน (แก้ไขโฆษณาได้) ดู migrations/005-shop-images.sql
CREATE TABLE IF NOT EXISTS shop_images (req_id TEXT NOT NULL, idx INTEGER NOT NULL, image TEXT NOT NULL, mime TEXT NOT NULL, PRIMARY KEY (req_id, idx));
CREATE TABLE IF NOT EXISTS shop_owners (shop_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
-- ประวัติหลังบ้าน (migrations/006-admin-log.sql)
CREATE TABLE IF NOT EXISTS admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL);
