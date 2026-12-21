// ทดสอบร้านเว็บ FROST กับฐานข้อมูลจริงในหน่วยความจำ (node:sqlite แทน D1 รัน migration 008+009): node frost.check.mjs
import assert from "assert";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "fs";
const { default: worker, frostIgn, frostProductCheck, promptpayPayload } = await import("./worker.js");

const sql = new DatabaseSync(":memory:");
sql.exec("CREATE TABLE sessions (token TEXT, user_id TEXT, name TEXT, avatar TEXT, at INTEGER, exp INTEGER); CREATE TABLE admin_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, who TEXT, kind TEXT, text TEXT);");
for (const f of ["008-frost-orders.sql", "009-frost-shop.sql", "010-frost-link.sql", "011-frost-points.sql", "012-frost-ranks.sql", "013-frost-won.sql"]) sql.exec(readFileSync("migrations/" + f, "utf8"));
const wrap = (q, a = []) => ({
  first: async () => q.get(...a) ?? null,
  all: async () => ({ results: q.all(...a) }),
  run: async () => { const r = q.run(...a); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: r.changes } }; },
});
const DB = { prepare: (s) => { const q = sql.prepare(s); return { ...wrap(q), bind: (...a) => wrap(q, a) }; }, batch: async (list) => { for (const x of list) await x.run(); } };
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const tok = (c) => c.repeat(64);
for (const [c, id, name] of [["a", "mc:11111111-1111-4111-8111-111111111111", "buyer"], ["b", "mc:03dade4d-449f-4238-9351-b95589c1bdfa", "PARIWATX"], ["c", "mc:33333333-3333-4333-8333-333333333333", "PARIWATX"], ["d", "222222222222222222", "discord"], ["e", "mc:52a151fb-5bd9-438e-8145-d8311360ec6c", "SkylaxyChannel"]])
  sql.prepare("INSERT INTO sessions VALUES (?, ?, ?, '', 0, ?)").run(await sha(tok(c)), id, name, Date.now() + 1e9);
globalThis.fetch = async () => { throw new Error("ห้ามยิงเน็ต"); };
const env = { DB, FROST_BOT_SECRET: "s".repeat(32), PROMPTPAY_ID: "0812345678", FROST_LINK_SECRET: "L".repeat(32) };
const ctx = { waitUntil() {} };
const ORIGIN = "https://frost.phuakphi.site";
const call = (path, { method = "GET", who = "a", body, bot } = {}) => worker.fetch(new Request("https://x" + path, { method,
  headers: { Origin: ORIGIN, Authorization: "Bearer " + (bot ? env.FROST_BOT_SECRET : tok(who)), ...(body && !(body instanceof FormData) && { "Content-Type": "application/json" }) },
  body: body instanceof FormData ? body : body && JSON.stringify(body) }), env, ctx);
const j = async (r) => ({ status: r.status, ...(await r.json()) });

// ชื่อในเกม / ตรวจข้อมูลสินค้า / QR ตรงกับบอท
assert.equal(frostIgn(".Steve Pro"), ".Steve_Pro"); assert.equal(frostIgn("Steve;op"), null);
assert.match(frostProductCheck({ id: "key-rare", cat: "key", name: "คีย์", price: 10, commands: "say hi" }).error, /\{ign\}/);
assert.equal(frostProductCheck({ id: "key-rare", cat: "key", name: "คีย์", price: 10, commands: "/crate key give {ign} rare 1\n\n" }).p.commands, "crate key give {ign} rare 1");
assert.equal(frostProductCheck({ id: "spin-box", cat: "box", name: "กล่อง", price: 10, commands: "give {ign} x" }).p?.cat, "box");
assert.equal(promptpayPayload("0812345678", 67), "00020101021229370016A000000677010111011300668123456785802TH5303764540567.0063047314");

// หน้าร้าน: ยศ 3 ตัวจาก migration ไม่ส่งคำสั่งในเกมออกไป
let r = await j(await call("/frost/products"));
assert.deepEqual(r.products.map((p) => p.id), ["frost", "cute", "smpplus"]); assert.equal(r.products[0].commands, undefined);
assert.match((await j(await call("/frost/qr?price=67"))).payload, /540567\.00/);

// หลังบ้าน: เฉพาะ UUID ใน FROST_ADMINS (c ใช้ชื่อเดียวกับแอดมินก็เข้าไม่ได้) / session Discord ใช้กับร้านไม่ได้เลย แม้บอทส่งรายชื่อมา
assert.equal((await call("/frost/staff", { method: "POST", bot: true, body: { ids: ["222222222222222222"] } })).status, 200);
env.ADMIN_IDS = "222222222222222222";
for (const path of ["/frost/admin/me", "/frost/my"]) assert.equal((await call(path, { who: "d" })).status, 401);
for (const path of ["/frost/slip", "/frost/points/buy"]) assert.equal((await call(path, { method: "POST", who: "d", body: {} })).status, 401);
for (const who of ["b", "e"]) assert.equal((await call("/frost/admin/me", { who })).status, 200);
assert.equal((await call("/frost/admin/me", { who: "c" })).status, 403);
// เพิ่มสินค้าใหม่ + รูป / ซ่อนแล้วหายจากหน้าร้าน
const png = "data:image/png;base64," + btoa("fakepng");
r = await j(await call("/frost/admin/products", { method: "POST", who: "b", body: { id: "key-rare", cat: "key", name: "คีย์ Rare", price: 29, perks: "สุ่มของหายาก", commands: "crate key give {ign} rare 1", image: png } }));
assert.equal(r.status, 200);
assert.ok((await j(await call("/frost/products"))).products.some((p) => p.id === "key-rare" && p.has_image));
assert.equal((await call("/frost/img/key-rare")).status, 200);
await call("/frost/admin/products", { method: "POST", who: "b", body: { id: "key-rare", cat: "key", name: "คีย์ Rare", price: 29, commands: "crate key give {ign} rare 1", hidden: true } });
assert.ok(!(await j(await call("/frost/products"))).products.some((p) => p.id === "key-rare"));
assert.equal((await call("/frost/img/key-rare")).status, 200); // แก้โดยไม่ส่งรูป = รูปเดิมยังอยู่

// ซื้อ: ส่งสลิปสินค้าที่ซ่อน = ไม่ได้ / สินค้าที่ขาย = เข้าคิวพร้อมราคา+คำสั่ง ณ ตอนซื้อ
const slip = (rank, ign = "Steve") => { const f = new FormData(); f.append("rank", rank); f.append("ign", ign); f.append("image", new File([new Uint8Array([1, 2])], "s.jpg", { type: "image/jpeg" })); return f; };
const tslip = (amount) => { const f = slip("topup"); f.append("amount", amount); return f; };
const pay = (user_id, points) => sql.prepare("INSERT INTO frost_orders (rank, ign, user_id, at, status, mode, points) VALUES ('topup', 'Steve', ?, 0, 'granted', 'manual', ?)").run(user_id, points);
for (const id of ["key-rare", "smpplus"]) { const x = await j(await call("/frost/slip", { method: "POST", body: slip(id) })); assert.equal(x.status, 409); assert.match(x.error, /เติมพ้อย/); } // สลิปซื้อของตรง ๆ ไม่ได้แล้ว
assert.equal(sql.prepare("SELECT COUNT(*) n FROM frost_orders").get().n, 0);
// ออเดอร์เก่าที่ซื้อด้วยเงินก่อนเปลี่ยนมาใช้พ้อย ยังตรวจ/คืน 5% ได้ตามเดิม
sql.exec("INSERT INTO frost_orders (rank, ign, user_id, user_name, at, status, slip, slip_mime, product_name, price, commands, mode) VALUES ('smpplus', 'Steve', 'mc:11111111-1111-4111-8111-111111111111', 'buyer', " + Date.now() + ", 'pending', 'AQI=', 'image/jpeg', 'SMP+', 67, 'frostgrant {ign} smpplus', 'slip')");
r = { id: Number(sql.prepare("SELECT max(id) id FROM frost_orders").get().id) };
const points = async (who = "a") => (await j(await call("/frost/my", { who }))).points;
assert.equal(await points(), 0); // สลิปยังไม่ตรวจ = ยังไม่ได้พ้อย
let q = await j(await call("/frost/queue", { bot: true }));
assert.equal(q.orders[0].price, 67); assert.equal(q.orders[0].commands.split("\n")[0], "frostgrant {ign} smpplus"); assert.equal(q.orders[0].mode, "slip"); assert.ok(q.orders[0].slip);
// บอทแจ้งผล -> หน้า "รายการของฉัน" + ยอดขายในหลังบ้าน
await call("/frost/done", { method: "POST", bot: true, body: { id: r.id, status: "granted", grantedAs: "Steve", transRef: "T1", amount: 67, sender: "ก" } });
assert.equal((await j(await call("/frost/my"))).orders[0].status, "granted");
assert.equal(await points(), 3); assert.equal(await points("c"), 0); // ซื้อด้วยเงินได้คืน 5% ปัดลง / แยกตามบัญชี
let ad = await j(await call("/frost/admin/orders", { who: "b" }));
assert.equal(ad.totals.all.baht, 67); assert.equal(ad.totals.today.n, 1);
// ส่งของซ้ำ + ให้ของด้วยมือ = ออเดอร์ใหม่ mode อื่น ไม่นับเป็นยอดขาย
assert.equal((await call("/frost/admin/resend", { method: "POST", who: "b", body: { id: r.id } })).status, 200);
assert.equal((await call("/frost/admin/give", { method: "POST", who: "b", body: { product: "cute", ign: ".Mochi", note: "รางวัลกิจกรรม" } })).status, 200);
assert.equal((await call("/frost/admin/give", { method: "POST", who: "b", body: { product: "cute", ign: "x y z ; op" } })).status, 400);
q = await j(await call("/frost/queue", { bot: true }));
assert.deepEqual(q.orders.map((o) => o.mode), ["resend", "manual"]);
assert.equal(q.orders[1].commands, "frostgrant {ign} cute");
ad = await j(await call("/frost/admin/orders", { who: "b" }));
assert.equal(ad.totals.all.n, 1);
for (const o of q.orders) await call("/frost/done", { method: "POST", bot: true, body: { id: o.id, status: "granted" } });
assert.equal(await points(), 3); assert.equal(await points("b"), 0); // ส่งซ้ำ/ให้ของ ไม่ได้พ้อย
// สลิปไม่ผ่าน -> ส่งซ้ำไม่ได้
r = await j(await call("/frost/slip", { method: "POST", body: tslip(75) }));
await call("/frost/done", { method: "POST", bot: true, body: { id: r.id, status: "rejected", reason: "สลิปนี้ใช้ไปแล้ว", transRef: "T1" } });
assert.equal(await points(), 3); // สลิปไม่ผ่าน ไม่ได้พ้อย
assert.equal((await call("/frost/admin/resend", { method: "POST", who: "b", body: { id: r.id } })).status, 409);
// กันยิงรัว: 8 สลิป/ชม.
for (let i = 0; i < 6; i++) await call("/frost/slip", { method: "POST", body: tslip(67) });
assert.equal((await call("/frost/slip", { method: "POST", body: tslip(67) })).status, 429);
// 🧪 ทดลองคำสั่ง: ทีมงานเท่านั้น / เข้าคิว mode test / ดูผลทีละออเดอร์ / ไม่นับยอดขาย
assert.equal((await call("/frost/admin/test", { method: "POST", who: "c", body: { commands: "say hi", ign: "Steve" } })).status, 403);
assert.match((await j(await call("/frost/admin/test", { method: "POST", who: "b", body: { commands: "random: boss a", ign: "Steve" } }))).error, /random/);
r = await j(await call("/frost/admin/test", { method: "POST", who: "b", body: { commands: "/random: fe spawn a | fe spawn b\nsay {ign}", ign: "Steve", name: "บอสสุ่ม" } }));
assert.equal(r.status, 200);
q = await j(await call("/frost/queue", { bot: true }));
const t1 = q.orders.find((o) => o.id === r.id);
assert.equal(t1.mode, "test"); assert.match(t1.commands, /^fe spawn [ab]\nsay \{ign\}$/);
await call("/frost/done", { method: "POST", bot: true, body: { id: r.id, status: "granted", reason: "fe spawn b → Boss spawned" } });
const one = await j(await call("/frost/admin/order?id=" + r.id, { who: "b" }));
assert.equal(one.status, "granted"); assert.match(one.reason, /Boss spawned/);
assert.equal((await j(await call("/frost/admin/orders", { who: "b" }))).totals.all.n, 1);
// ล็อกอินด้วยบัญชีมายคราฟ: ขอโค้ด → ปลั๊กอินยืนยัน → หน้าเว็บรับ session ได้ครั้งเดียว → ซื้อได้ในชื่อตัวละคร
const link = (body, secret = env.FROST_LINK_SECRET) => worker.fetch(new Request("https://x/frost/link", { method: "POST", headers: { Authorization: "Bearer " + secret, "Content-Type": "application/json" }, body: JSON.stringify(body) }), env, ctx);
const st = await j(await call("/frost/link/start", { method: "POST" }));
assert.match(st.code, /^\d{6}$/); assert.match(st.poll, /^[0-9a-f]{64}$/);
assert.ok((await j(await call("/frost/link/poll?poll=" + st.poll))).pending);
const uuid = "12345678-1234-1234-1234-123456789abc";
assert.equal((await link({ code: st.code, uuid, name: ".Mochi" }, "x".repeat(32))).status, 401);
assert.equal((await link({ code: "000000", uuid, name: ".Mochi" })).status, 404);
assert.equal((await link({ code: st.code, uuid, name: "bad name" })).status, 400);
assert.equal((await link({ code: st.code, uuid, name: ".Mochi" })).status, 200);
assert.equal((await link({ code: st.code, uuid, name: ".Other" })).status, 404); // โค้ดใช้ไปแล้ว
const got = await j(await call("/frost/link/poll?poll=" + st.poll));
assert.match(got.token, /^[0-9a-f]{64}$/); assert.equal(got.name, ".Mochi");
assert.equal((await call("/frost/link/poll?poll=" + st.poll)).status, 410); // รับได้ครั้งเดียว
const mcTok = got.token;
const me = await (await worker.fetch(new Request("https://x/auth/me", { headers: { Origin: ORIGIN, Authorization: "Bearer " + mcTok } }), env, ctx)).json();
assert.equal(me.name, ".Mochi"); assert.equal(me.admin, false);
const f2 = new FormData(); f2.append("rank", "topup"); f2.append("amount", 50); f2.append("image", new File([new Uint8Array([1])], "s.jpg", { type: "image/jpeg" }));
r = await j(await worker.fetch(new Request("https://x/frost/slip", { method: "POST", headers: { Origin: ORIGIN, Authorization: "Bearer " + mcTok }, body: f2 }), env, ctx));
assert.equal(r.status, 200);
assert.equal(sql.prepare("SELECT user_id FROM frost_orders WHERE id = ?").get(r.id).user_id, "mc:" + uuid);
// คนที่ล็อกอินด้วยมายคราฟ ไม่ใช่ทีมงาน
assert.equal((await worker.fetch(new Request("https://x/frost/admin/me", { headers: { Origin: ORIGIN, Authorization: "Bearer " + mcTok } }), env, ctx)).status, 403);
// ---- พ้อย: เติมด้วยสลิป / ใช้ซื้อของ / คืนเมื่อส่งของไม่สำเร็จ ----
const topup = (amount, who = "c") => { const f = new FormData(); f.append("rank", "topup"); f.append("amount", amount); f.append("image", new File([new Uint8Array([1])], "s.jpg", { type: "image/jpeg" })); return call("/frost/slip", { method: "POST", who, body: f }); };
const doneBy = (id, status, x = {}) => call("/frost/done", { method: "POST", bot: true, body: { id, status, ...x } });
const pbuy = (product, who = "c", ign = "Steve") => call("/frost/points/buy", { method: "POST", who, body: { product, ign } });
for (const bad of ["9", "10.5", "-50", "abc", "100001"]) assert.equal((await topup(bad)).status, 400);
sql.exec("DELETE FROM frost_orders WHERE status = 'pending'");
r = await j(await topup("100")); assert.equal(r.status, 200); assert.equal(await points("c"), 0);
q = await j(await call("/frost/queue", { bot: true }));
assert.equal(q.orders[0].mode, "slip"); assert.equal(q.orders[0].price, 100); assert.equal(q.orders[0].commands, "list"); assert.ok(frostIgn(q.orders[0].ign));
await doneBy(r.id, "queued", { transRef: "T9", amount: 100 }); assert.equal(await points("c"), 100); // เซิร์ฟเกมปิด พ้อยก็เข้า
await doneBy(r.id, "granted", { transRef: "T9", amount: 100 }); assert.equal(await points("c"), 100); // แจ้งผลซ้ำ ไม่ได้พ้อยซ้ำ
assert.equal((await j(await call("/frost/admin/orders", { who: "b" }))).totals.all.baht, 167); // เงินเติมพ้อยนับเป็นยอดขาย
assert.equal((await call("/frost/admin/resend", { method: "POST", who: "b", body: { id: r.id } })).status, 409);
r = await j(await topup("50")); await doneBy(r.id, "rejected", { reason: "สลิปซ้ำ" }); assert.equal(await points("c"), 100);
// ซื้อพร้อมกัน 2 ครั้ง พ้อยพอแค่ครั้งเดียว
const two = await Promise.all([pbuy("smpplus"), pbuy("smpplus")]);
assert.deepEqual(two.map((x) => x.status).sort(), [200, 409]); assert.equal(await points("c"), 33);
r = await two.find((x) => x.status === 200).json();
q = await j(await call("/frost/queue", { bot: true }));
assert.equal(q.orders[0].mode, "manual"); assert.equal(q.orders[0].commands.split("\n")[0], "frostgrant {ign} smpplus"); assert.equal(q.orders[0].id, r.id);
await doneBy(r.id, "rejected", { reason: "เซิร์ฟปิด" }); assert.equal(await points("c"), 100); // ส่งของไม่สำเร็จ = คืนพ้อย
assert.equal((await call("/frost/admin/resend", { method: "POST", who: "b", body: { id: r.id } })).status, 409);
r = await j(await pbuy("smpplus")); await doneBy(r.id, "granted", { grantedAs: "Steve" }); assert.equal(await points("c"), 33);
assert.equal((await pbuy("frost")).status, 409); assert.equal((await pbuy("key-rare")).status, 400); assert.equal((await pbuy("cute", "c", "a;op")).status, 400); assert.equal((await pbuy("cute", "z")).status, 401);
assert.equal((await j(await call("/frost/my", { who: "c" }))).orders[0].points, -67);
assert.equal((await j(await call("/frost/admin/orders", { who: "b" }))).totals.all.baht, 167); // ใช้พ้อย ไม่นับยอดขายซ้ำ
// ---- อัปเกรดยศ: จ่ายส่วนต่าง เฉพาะตัวละครที่ล็อกอิน ----
sql.exec("DELETE FROM frost_orders");
const rankSync = (body, secret = env.FROST_LINK_SECRET) => worker.fetch(new Request("https://x/frost/link/rank", { method: "POST", headers: { Authorization: "Bearer " + secret }, body: JSON.stringify(body) }), env, ctx);
const mcReq = (path, init = {}) => worker.fetch(new Request("https://x" + path, { ...init, headers: { Origin: ORIGIN, Authorization: "Bearer " + mcTok } }), env, ctx);
pay("mc:" + uuid, 1000);
const mcPts = (product, ign, price) => mcReq("/frost/points/buy", { method: "POST", body: JSON.stringify({ product, ign, price }) });
const own = async () => (await j(await mcReq("/frost/my"))).own;
const lastOrder = () => sql.prepare("SELECT * FROM frost_orders ORDER BY id DESC").get();
assert.equal((await rankSync({ uuid, name: ".Mochi", ranks: ["smpplus"] }, "x".repeat(32))).status, 401);
assert.equal((await rankSync({ uuid, name: ".Mochi", ranks: ["a,b"] })).status, 400);
assert.equal(await own(), null); assert.equal((await mcPts("frost", ".Mochi", 115)).status, 200); // ยังไม่รู้ยศ = ราคาเต็ม
await rankSync({ uuid, name: ".Mochi", ranks: ["default", "smpplus"] });
assert.equal((await own()).id, "smpplus");
// มียศซิงก์แล้ว = ปลั๊กอินตัวใหม่ → โค้ด 10 หลัก ใช้ล็อกอินได้จริง
{ const s10 = await j(await call("/frost/link/start", { method: "POST" })); assert.match(s10.code, /^\d{10}$/);
  assert.equal((await link({ code: s10.code + "123", uuid, name: ".Mochi" })).status, 400);
  assert.equal((await link({ code: s10.code, uuid, name: ".Mochi" })).status, 200); assert.match((await j(await call("/frost/link/poll?poll=" + s10.poll))).token, /^[0-9a-f]{64}$/); }
assert.equal((await mcPts("frost", ".Mochi", 115)).status, 409); // หน้าเว็บโชว์ราคาไม่ตรง = ไม่รับ
assert.equal((await mcPts("frost", ".Mochi", 1)).status, 409);
r = await j(await mcPts("frost", ".mochi", 48)); assert.equal(r.status, 200); // 115 - 67
assert.equal(lastOrder().price, 48); assert.match(lastOrder().product_name, /อัปเกรดจาก SMP\+/); assert.equal(lastOrder().commands, "frostgrant {ign} frost");
assert.equal((await mcPts("frost", ".Friend", 48)).status, 409); assert.equal((await mcPts("frost", ".Friend", 115)).status, 200); // ให้เพื่อน = ราคาเต็ม
assert.equal((await mcPts("smpplus", ".Mochi", 67)).status, 409); // มีแล้ว
assert.equal((await mcPts("frost", ".Mochi")).status, 200); assert.equal(lastOrder().price, 115); // หน้าเก่าที่ยังไม่รีเฟรช = ราคาเต็มเหมือนเดิม
assert.equal((await call("/frost/points/buy", { method: "POST", who: "b", body: { product: "frost", ign: ".Mochi", price: 48 } })).status, 409); // คนอื่นใช้ส่วนลดของตัวละครนี้ไม่ได้
await doneBy(r.id, "granted", { grantedAs: ".Mochi", transRef: "U1", amount: 48 });
assert.equal((await own()).id, "frost"); // ได้ยศใหม่แล้ว ซื้อต่อคิดจากยศใหม่ทันที
sql.prepare("UPDATE frost_orders SET points = 500 WHERE id = ?").run(r.id);
sql.exec("INSERT INTO frost_products (id, cat, name, price, commands) VALUES ('aurora', 'rank', 'AURORA', 200, 'frostgrant {ign} aurora')");
assert.equal((await mcPts("aurora", ".Mochi", 200)).status, 409);
r = await j(await mcPts("aurora", ".Mochi", 85)); assert.equal(r.status, 200); assert.equal(lastOrder().points, -85);
await doneBy(r.id, "rejected"); assert.equal((await own()).id, "frost"); // ส่งไม่สำเร็จ ยศไม่เปลี่ยน
await rankSync({ uuid, name: ".Mochi", ranks: ["default"] }); assert.equal(await own(), null); // โดนถอดยศ = ส่วนลดหาย
// ของสุ่มแบบมีชื่อ: สุ่มที่ API / ไม่บอกผลก่อนของส่ง / ส่งซ้ำได้ของเดิม / คำสั่งไม่หลุดหน้าเว็บ
{
  const { frostRoll, frostSpins } = await import("./worker.js"), line = "random: ตาบอด => fe {ign} blind | ขุด 3×3 => /fe {ign} tunnel";
  assert.deepEqual(frostSpins(line), ["ตาบอด", "ขุด 3×3"]); assert.equal(frostSpins("random: a | b"), null); assert.equal(frostSpins("give {ign} x"), null);
  const n = {}; for (let i = 0; i < 4000; i++) { const x = frostRoll(line); n[x.won + ":" + x.commands] = (n[x.won + ":" + x.commands] ?? 0) + 1; }
  assert.deepEqual(Object.keys(n).sort(), ["ขุด 3×3:fe {ign} tunnel", "ตาบอด:fe {ign} blind"]); assert.ok(Object.values(n).every((v) => v > 1800));
  assert.deepEqual(frostRoll("give {ign} x\nsay hi"), { commands: "give {ign} x\nsay hi", won: null });
  assert.match((await j(await call("/frost/admin/test", { method: "POST", who: "b", body: { commands: "random: ก => a | b", ign: "Steve" } }))).error, /ครบ/);
  sql.prepare("INSERT INTO frost_products (id, cat, name, price, commands) VALUES ('spin', 'item', 'สุ่ม', 25, ?)").run(line);
  const pub = (await j(await call("/frost/products"))).products.find((p) => p.id === "spin"); assert.equal(pub.spins.length, 2); assert.ok(!("commands" in pub));
  sql.prepare("UPDATE frost_orders SET points = 500 WHERE id = (SELECT max(id) FROM frost_orders WHERE user_id LIKE 'mc:%')").run();
  r = await j(await mcPts("spin", ".Mochi", 25)); assert.equal(r.status, 200);
  const o = lastOrder(), won = o.won; assert.ok(pub.spins.includes(won)); assert.ok(!o.commands.includes("random:"));
  const mine = async () => (await j(await mcReq("/frost/my"))).orders.find((x) => x.id === r.id);
  assert.equal((await mine()).won, null); // ยังไม่ส่ง = ไม่บอกผล
  await doneBy(r.id, "granted"); assert.equal((await mine()).won, won);
  await call("/frost/admin/resend", { method: "POST", who: "b", body: { id: r.id } }); assert.equal(lastOrder().commands, o.commands); assert.equal(lastOrder().won, won);
}
// ประกาศในเกม: ซื้อของที่ไม่ใช่ยศ = มี 1 บรรทัดท้าย / ยศ เติมพ้อย ทีมงานให้ของ ส่งซ้ำ = ไม่มี / ไม่บอกผลสุ่ม
{
  const { frostAnnounce } = await import("./worker.js"), said = (c) => JSON.parse(c.replace("tellraw @a ", "")).map((x) => x.text ?? x).join("");
  assert.equal(said(frostAnnounce({ user_id: "mc:1", user_name: "Steve", ign: "steve", product_name: "CUTE♥" })), "❄ FROST SHOP » {ign} ได้ซื้อ CUTE♥ ในเว็บ");
  assert.equal(said(frostAnnounce({ user_id: "mc:1", user_name: "Steve", ign: "Alex", product_name: 'A"B' })), '❄ FROST SHOP » Steve ได้ซื้อ A"B ให้ {ign} ในเว็บ');
  assert.ok(!frostAnnounce({ user_id: "123", user_name: "ชื่อดิส", ign: "Alex", product_name: "X" }).includes("ชื่อดิส"));
  sql.exec("UPDATE frost_orders SET status = 'granted' WHERE status = 'pending'");
  sql.prepare("UPDATE frost_orders SET points = 500 WHERE id = (SELECT max(id) FROM frost_orders WHERE user_id LIKE 'mc:%')").run();
  r = await j(await mcPts("spin", ".Mochi", 25)); const won = lastOrder().won;
  pay("mc:03dade4d-449f-4238-9351-b95589c1bdfa", 200); await call("/frost/points/buy", { method: "POST", who: "b", body: { product: "frost", ign: "Steve" } });
  const tu = slip("topup", ""); tu.set("amount", "20"); await call("/frost/slip", { method: "POST", who: "b", body: tu });
  await call("/frost/admin/give", { method: "POST", who: "b", body: { product: "frost", ign: "Steve" } });
  const q = (await j(await call("/frost/queue", { bot: true }))).orders; assert.equal(q.length, 4);
  assert.deepEqual(q.map((o) => o.commands.split("\n").filter((c) => c.startsWith("tellraw")).length), [1, 0, 0, 0]); // ยศ = FrostGrant ประกาศเอง
  assert.ok(!("sale" in q[0])); assert.ok(!q[0].commands.split("\n").at(-1).includes(won)); assert.ok(!sql.prepare("SELECT commands FROM frost_orders WHERE id = ?").get(r.id).commands.includes("tellraw"));
}
console.log("✓ ร้านเว็บ FROST ผ่านทุกข้อ");
