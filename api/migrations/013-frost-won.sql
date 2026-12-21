-- ของสุ่มในร้าน: ชื่อสิ่งที่สุ่มได้ของออเดอร์นั้น (วงล้อหน้าเว็บหยุดที่ชื่อนี้) null = ไม่ใช่ของสุ่ม
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/013-frost-won.sql
ALTER TABLE frost_orders ADD COLUMN won TEXT;
