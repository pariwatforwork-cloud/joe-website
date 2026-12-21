-- พ้อยร้าน FROST: ทุกออเดอร์จดพ้อยที่ได้ (+) / ใช้ (-) ไว้ในแถวเดียวกัน ยอดคงเหลือ = SUM(points) ของบัญชีนั้น
-- mode เพิ่ม: topup (เติมพ้อยด้วยสลิป 1 บาท = 1 พ้อย) / points (ใช้พ้อยซื้อของ)
-- ออเดอร์เก่าที่ผ่านแล้วได้เต็มจำนวนตามที่เคยโชว์ไว้ หลังจากนี้ซื้อด้วยเงินได้คืน 5%
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/011-frost-points.sql
ALTER TABLE frost_orders ADD COLUMN points INTEGER NOT NULL DEFAULT 0;
UPDATE frost_orders SET points = CAST(COALESCE(amount, price, 0) AS INTEGER) WHERE mode = 'slip' AND status IN ('granted', 'queued');
