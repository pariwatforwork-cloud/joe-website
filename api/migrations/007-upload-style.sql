-- แฟนอาร์ตจากเว็บ: แนวรูป + ป้าย NSFW (เบลอไว้บนเว็บ กดดูต้องยืนยัน)
ALTER TABLE uploads ADD COLUMN style TEXT NOT NULL DEFAULT 'other';
ALTER TABLE uploads ADD COLUMN nsfw INTEGER NOT NULL DEFAULT 0;
