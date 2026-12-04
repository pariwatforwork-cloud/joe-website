-- โฆษณาร้าน: หลายรูป (สูงสุด 5) + เจ้าของร้านแก้ไขโฆษณาได้ รันครั้งเดียว: npx wrangler d1 execute phuakphi --remote --file migrations/005-shop-images.sql
CREATE TABLE IF NOT EXISTS shop_images (req_id TEXT NOT NULL, idx INTEGER NOT NULL, image TEXT NOT NULL, mime TEXT NOT NULL, PRIMARY KEY (req_id, idx));
CREATE TABLE IF NOT EXISTS shop_owners (shop_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
ALTER TABLE shop_requests ADD COLUMN shop_id TEXT;
UPDATE shop_requests SET shop_id = id WHERE shop_id IS NULL;
INSERT OR IGNORE INTO shop_owners (shop_id, user_id) SELECT id, user_id FROM shop_requests;
