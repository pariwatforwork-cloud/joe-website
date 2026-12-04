// ทดสอบ API: รัน `npx wrangler dev --local --port 8787` ก่อน แล้ว node api.check.js [url]
const assert = require("assert");
const API = process.argv[2] ?? "http://127.0.0.1:8787";
const O = { "Content-Type": "application/json", Origin: "http://localhost:8642" };
const post = (p, b, h = O) => fetch(API + p, { method: "POST", headers: h, body: JSON.stringify(b) });
const id = () => crypto.randomUUID();

(async () => {
  const src = (await (await fetch("https://phuakphi.site/fanart.json")).json())[0].src;
  const a = id(), b = id();
  const base = (await (await fetch(`${API}/likes`)).json()).counts[src] ?? 0;

  // กดหัวใจ 2 คน = +2, กดซ้ำไม่เพิ่ม
  assert.equal((await (await post("/like", { src, voter: a, on: true })).json()).n, base + 1);
  assert.equal((await (await post("/like", { src, voter: a, on: true })).json()).n, base + 1);
  assert.equal((await (await post("/like", { src, voter: b, on: true })).json()).n, base + 2);
  const l = await (await fetch(`${API}/likes?voter=${a}`)).json();
  assert.equal(l.counts[src], base + 2);
  assert.deepEqual(l.mine, [src]);
  // เอาหัวใจออก = -1, เอาออกซ้ำไม่ลด
  assert.equal((await (await post("/like", { src, voter: a, on: false })).json()).n, base + 1);
  assert.equal((await (await post("/like", { src, voter: a, on: false })).json()).n, base + 1);
  assert.equal((await (await post("/like", { src, voter: b, on: false })).json()).n, base);

  // ข้อมูลผิด / รูปที่ไม่มีจริง / เว็บอื่นยิงมา = ไม่รับ
  assert.equal((await post("/like", { src: "fanart/nope.webp", voter: a })).status, 404);
  assert.equal((await post("/like", { src, voter: "x" })).status, 400);
  assert.equal((await post("/like", { src, voter: a }, { "Content-Type": "application/json", Origin: "https://evil.example" })).status, 403);

  // ยอดเข้าชม: คนเดิมวันเดียวกันนับครั้งเดียว
  const v1 = await (await post("/view", { visitor: a })).json();
  const v2 = await (await post("/view", { visitor: a })).json();
  const v3 = await (await post("/view", { visitor: b })).json();
  assert.equal(v2.total, v1.total);
  assert.equal(v3.total, v1.total + 1);
  assert.equal(v3.today, v1.today + 1);
  assert.equal((await post("/view", { visitor: "x" })).status, 400);
  // เบราว์เซอร์ถามก่อนส่ง (preflight) ต้องได้ 204 + อนุญาตเว็บเรา
  const pre = await fetch(API + "/like", { method: "OPTIONS", headers: { Origin: "http://localhost:8642", "Access-Control-Request-Method": "POST" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), "http://localhost:8642");
  // ส่งแฟนอาร์ต (รันกับเครื่องตัวเองเท่านั้น ไม่งั้นรูปทดสอบไปค้างในคิวจริง)
  if (/127\.0\.0\.1|localhost/.test(API)) {
    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
    const up = (file, artist = "ทดสอบ", gallery = "fanart.json", origin = O.Origin) => {
      const fd = new FormData();
      if (file) fd.append("file", new Blob([file]), "a.png");
      fd.append("artist", artist); fd.append("gallery", gallery);
      return fetch(API + "/upload", { method: "POST", body: fd, headers: { Origin: origin } });
    };
    assert.equal((await up(png, "x", "fanart.json", "https://evil.example")).status, 403);
    assert.equal((await up(Buffer.from("<svg/>"))).status, 415); // ไม่ใช่รูปจริง
    assert.equal((await up(png, "")).status, 400); // ไม่ใส่ชื่อ
    assert.equal((await up(png, "x", "hack.json")).status, 400); // แกลเลอรีมั่ว
    assert.equal((await up(Buffer.alloc(1500 * 1024))).status, 413);
    let codes = [];
    for (let i = 0; i < 7; i++) codes.push((await up(png)).status);
    assert.ok(codes.includes(200) && codes.at(-1) === 429, "ส่งเกินชั่วโมงละ 5 ต้องโดนบล็อก: " + codes);
    // หลังบ้าน: ไม่มี token / token ปลอม = เข้าไม่ได้
    assert.equal((await fetch(API + "/uploads")).status, 401);
    assert.equal((await fetch(API + "/uploads", { headers: { Authorization: "Bearer nope" } })).status, 401);
  }
  console.log("API OK", { src, views: v3 });
})().catch((e) => { console.error(e); process.exit(1); });
