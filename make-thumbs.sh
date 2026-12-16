#!/usr/bin/env bash
# รูปย่อแฟนอาร์ต: fanart/<ชื่อ>.<นามสกุล> -> fanart/t/<ชื่อ>.webp (กว้างไม่เกิน 480px) ให้การ์ดบนเว็บโหลดเบา ๆ
# รูปเต็มยังใช้ตอนกดดูรูปใหญ่ / ทำเฉพาะรูปที่ยังไม่มีรูปย่อ / ลบรูปย่อที่รูปต้นฉบับถูกลบไปแล้ว
set -u
mkdir -p fanart/t
made=0
for f in fanart/*.png fanart/*.jpg fanart/*.jpeg fanart/*.webp fanart/*.gif; do
  [ -f "$f" ] || continue
  b=$(basename "$f"); t="fanart/t/${b%.*}.webp"
  [ -f "$t" ] && continue
  ffmpeg -v error -y -i "$f" -frames:v 1 -vf "scale='min(480,iw)':-2" -c:v libwebp -quality 72 "$t" && made=$((made+1)) || echo "ข้าม $f"
done
for t in fanart/t/*.webp; do
  [ -f "$t" ] || continue
  n=$(basename "$t" .webp)
  ls fanart/"$n".* >/dev/null 2>&1 || rm -f "$t"
done
echo "สร้างรูปย่อใหม่ $made รูป"
