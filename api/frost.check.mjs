// ทดสอบเว็บเติมยศ FROST (จำลอง D1 ไม่ต้องรัน wrangler): node frost.check.mjs
import assert from "assert";
const { default: worker, frostIgn } = await import("./worker.js");

assert.equal(frostIgn(" Steve_123 "), "Steve_123");
assert.equal(frostIgn(".Steve Pro"), ".Steve_Pro");
assert.equal(frostIgn("ab"), null);
assert.equal(frostIgn("Steve;op me"), null);

const rows = [];
const DB = { prepare: (sql) => ({ bind: (...a) => ({
  first: async () => sql.includes("FROM sessions") ? { user_id: "111111111111111111", name: "joe", avatar: "" }
    : sql.includes("COUNT(*)") ? { n: rows.filter((r) => r.user_id === a[0] && r.at > a[1]).length } : null,
  run: async () => {
    if (sql.startsWith("INSERT INTO frost_orders")) { const [rank, ign, user_id, user_name, at, slip, slip_mime] = a;
      rows.push({ id: rows.length + 1, rank, ign, user_id, user_name, at, status: "pending", slip, slip_mime }); return { meta: { last_row_id: rows.length } }; }
    if (sql.startsWith("UPDATE frost_orders")) { const r = rows.find((x) => x.id === a[6] && x.status === "pending");
      if (r) Object.assign(r, { status: a[0], reason: a[1], granted_as: a[2], trans_ref: a[3], amount: a[4], sender: a[5], slip: null }); }
    return {};
  },
  all: async () => ({ results: rows.filter((r) => r.user_id === a[0]).reverse() }),
}), all: async () => ({ results: rows.filter((r) => r.status === "pending") }) }) };
globalThis.fetch = async () => { throw new Error("ห้ามยิงเน็ต: API ไม่เรียก EasySlip เองแล้ว"); };
const env = { DB, FROST_BOT_SECRET: "s".repeat(32) };
const ctx = { waitUntil() {} };
const O = { Origin: "https://frost.phuakphi.site", Authorization: "Bearer " + "a".repeat(64) };
const send = (rank = "smpplus", ign = "Steve", type = "image/jpeg") => { const f = new FormData(); f.append("rank", rank); f.append("ign", ign);
  f.append("image", new File([new Uint8Array([1, 2, 3])], "s.jpg", { type })); return worker.fetch(new Request("https://x/frost/slip", { method: "POST", headers: O, body: f }), env, ctx); };

let r = await send();
assert.equal(r.status, 200, await r.clone().text());
assert.equal(rows[0].status, "pending"); assert.ok(rows[0].slip);
assert.equal((await send("vip")).status, 400);
assert.equal((await send("smpplus", "a b c d e f g h i j k")).status, 400);
assert.equal((await send("smpplus", "Steve", "text/plain")).status, 400);
for (let i = 0; i < 7; i++) await send();
assert.equal((await send()).status, 429); // เกิน 8 ครั้ง/ชม.
// บอทดึงคิว: ต้องมีรหัสลับ
assert.equal((await worker.fetch(new Request("https://x/frost/queue"), env, ctx)).status, 401);
const B = { Authorization: "Bearer " + env.FROST_BOT_SECRET };
const q = await (await worker.fetch(new Request("https://x/frost/queue", { headers: B }), env, ctx)).json();
assert.ok(q.orders.length >= 1);
const done = (b) => worker.fetch(new Request("https://x/frost/done", { method: "POST", headers: { ...B, "Content-Type": "application/json" }, body: JSON.stringify(b) }), env, ctx);
assert.equal((await done({ id: 1, status: "granted", grantedAs: "Steve", transRef: "T1", amount: 67, sender: "ก" })).status, 200);
assert.equal(rows[0].status, "granted"); assert.equal(rows[0].trans_ref, "T1"); assert.equal(rows[0].slip, null);
await done({ id: 2, status: "rejected", reason: "สลิปนี้ใช้ไปแล้ว", transRef: "T1" });
assert.equal(rows[1].trans_ref, null); // ไม่ผ่าน = ไม่เก็บเลขรายการ (ไม่ชน UNIQUE)
const my = await (await worker.fetch(new Request("https://x/frost/my", { headers: O }), env, ctx)).json();
assert.ok(my.orders.length);
console.log("✓ เว็บเติมยศ FROST ผ่านทุกข้อ");
