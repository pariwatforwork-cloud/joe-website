-- ร้านเว็บ FROST: สินค้า (แก้ในหลังบ้าน) + ทีมงาน (บอท Frost ส่งรายชื่อมาให้ทุก 5 นาที) + ข้อมูลสินค้าในออเดอร์ ณ ตอนซื้อ
-- รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/009-frost-shop.sql
CREATE TABLE IF NOT EXISTS frost_products (id TEXT PRIMARY KEY, cat TEXT NOT NULL DEFAULT 'item', name TEXT NOT NULL, price REAL NOT NULL,
  tag TEXT NOT NULL DEFAULT '', perks TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'ice', image TEXT, image_mime TEXT,
  commands TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS frost_staff (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
-- mode: slip (ซื้อด้วยสลิป) / manual (ทีมงานให้ของ) / resend (ส่งของซ้ำ)
ALTER TABLE frost_orders ADD COLUMN product_name TEXT NOT NULL DEFAULT '';
ALTER TABLE frost_orders ADD COLUMN price REAL;
ALTER TABLE frost_orders ADD COLUMN commands TEXT NOT NULL DEFAULT '';
ALTER TABLE frost_orders ADD COLUMN mode TEXT NOT NULL DEFAULT 'slip';
ALTER TABLE frost_orders ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE frost_orders ADD COLUMN by_name TEXT NOT NULL DEFAULT '';
-- ยศ 3 ตัวเดิม (ราคา/สิทธิ์ตรงกับบอท) — แก้ต่อในหลังบ้านได้
INSERT OR IGNORE INTO frost_products (id, cat, name, price, tag, perks, color, commands, sort, updated_at) VALUES
 ('frost', 'rank', 'FROST', 115, 'ยศสูงสุด ธีมน้ำแข็ง', 'ได้ทุกอย่างของ CUTE♥ และ SMP+
ป้าย FROST❄ + ชื่อฟ้าน้ำแข็งวิบวับใน TAB และแชท
ขี่กัสต์แสนสุข (Happy Ghast) และไอรอนโกเลมในล็อบบี้/เกาะตกปลา
/back /condense /book เพิ่ม
sethome 8 หลัง · ลงประมูลได้ 25 ชิ้น
ภาษีร้าน /shop และประมูลเหลือ 1%', 'ice', 'frostgrant {ign} frost', 1, 0),
 ('cute', 'rank', 'CUTE♥', 75, 'ยศน่ารัก ชมพูหวาน', 'ได้ทุกอย่างของ SMP+
ป้าย CUTE♥ + ชื่อชมพูวิบวับใน TAB และแชท
/skull หัวผู้เล่น · /firework
sethome 6 หลัง · ลงประมูลได้ 20 ชิ้น
ภาษีร้าน /shop และประมูลเหลือ 2%', 'pink', 'frostgrant {ign} cute', 2, 0),
 ('smpplus', 'rank', 'SMP+', 67, 'ยศสนับสนุนเริ่มต้น', 'ป้าย SMP+ + ชื่อสีทองใน TAB และแชท
สัตว์เลี้ยงและเอฟเฟกต์ทุกแบบ · คอสเมติก · ตั้งชื่อสัตว์เลี้ยง
/nick สีชื่อ · /hat · /enderchest · /workbench · บินในล็อบบี้
เข้าเซิร์ฟได้แม้คนเต็ม · sethome 5 หลัง
ภาษีร้าน /shop และประมูลเหลือ 3%', 'gold', 'frostgrant {ign} smpplus', 3, 0);
