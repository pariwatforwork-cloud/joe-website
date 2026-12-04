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
  console.log("API OK", { src, views: v3 });
})().catch((e) => { console.error(e); process.exit(1); });
