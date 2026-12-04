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
