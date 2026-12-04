-- รันครั้งเดียว (ทั้ง --local และ --remote): คิวแฟนอาร์ตเก็บว่าใครส่ง (บัญชี Discord)
ALTER TABLE uploads ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE uploads ADD COLUMN user_name TEXT NOT NULL DEFAULT '';
