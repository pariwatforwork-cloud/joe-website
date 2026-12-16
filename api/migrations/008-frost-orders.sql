-- เว็บเติมยศ FROST SMP (frost.phuakphi.site): สลิปรอบอท Frost ดึงไปตรวจกับ EasySlip แล้วให้ยศผ่าน RCON
-- status: pending (รอบอท) / granted / queued (ได้ยศตอนเข้าเกมครั้งแรก หรือเซิร์ฟปิด บอทลองใหม่เอง) / rejected
-- trans_ref UNIQUE = กันพลาดอีกชั้น (ตัวกันสลิปซ้ำหลักคือสมุด smpplus-orders.json ของบอท ใช้ร่วมกับในดิส)
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/008-frost-orders.sql
CREATE TABLE IF NOT EXISTS frost_orders (id INTEGER PRIMARY KEY AUTOINCREMENT, trans_ref TEXT UNIQUE, rank TEXT NOT NULL, ign TEXT NOT NULL,
  user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', amount REAL, sender TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL,
  status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', granted_as TEXT, slip TEXT, slip_mime TEXT);
CREATE INDEX IF NOT EXISTS frost_orders_user ON frost_orders (user_id, at);
CREATE INDEX IF NOT EXISTS frost_orders_status ON frost_orders (status);
