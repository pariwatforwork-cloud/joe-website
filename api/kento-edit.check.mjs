// ทดสอบแก้ใบสมัคร KENTO (จำลอง D1 + Discord ไม่ต้องรัน wrangler): node kento-edit.check.mjs
import assert from "assert";
const { default: worker, kentoAdminList } = await import("./worker.js");
const UID = "123456789012345678";
const row = { data: JSON.stringify({ mc: "Old_1", age: "15", charName: "เก่า", charAge: "18", from: "x", group: "AKATSUKI", personality: "x", exp: "x", story: "y".repeat(60) }), channel_id: "1", msg_id: "2", at: 1 };
let updated = null, calls = [], cardFields = [], cardButtons = [{ type: 1, components: [{ custom_id: "kt:app:call:1" }] }];
const DB = { prepare: (sql) => ({ bind: (...a) => ({
  first: async () => sql.includes("FROM sessions") ? { user_id: UID, name: "joe", avatar: "" } : sql.includes("kento_apply") ? row : null,
  run: async () => { if (sql.startsWith("UPDATE kento_apply")) updated = a; return {}; },
  all: async () => ({ results: [] }) }) }) };
globalThis.fetch = async (u, o = {}) => {
  calls.push([o.method ?? "GET", String(u), o.body && JSON.parse(o.body)]);
  if (String(u).includes("/messages/2") && (o.method ?? "GET") === "GET") return new Response(JSON.stringify({ content: "เดิม", components: cardButtons, embeds: [{ title: "✅ ใบสมัคร: เก่า", color: 5, fields: cardFields }] }));
  return new Response("{}");
};
const env = { DB, KENTO_BOT_TOKEN: "t" };
const send = (body) => worker.fetch(new Request("https://x/kento/apply", { method: "POST", headers: { Origin: "https://kento.phuakphi.site", Authorization: "Bearer " + "a".repeat(64), "Content-Type": "application/json" },
  body: JSON.stringify(body) }), env, { waitUntil() {} });
const f = { ...JSON.parse(row.data), charName: "ใหม่", agree: true };

// รอตรวจ + edit:true = แก้การ์ดเดิม (PATCH) + อัปเดต D1 ไม่โพสต์ใหม่
let r = await send({ ...f, edit: true });
assert.equal(r.status, 200, await r.clone().text());
assert.equal((await r.json()).edited, true);
assert.ok(calls.some(([m, u]) => m === "PATCH" && u.endsWith("/channels/1/messages/2")));
assert.ok(!calls.some(([m, u]) => m === "POST" && u.endsWith("/channels/1/messages")));
assert.equal(JSON.parse(updated[0]).charName, "ใหม่");
// รอตรวจ แต่ไม่ได้ส่ง edit = ยังห้ามส่งซ้ำ
assert.equal((await send(f)).status, 429);
// ทีมงานกด 📞 / ✅ แล้ว = ยังแก้ได้ ช่องสถานะ สี หัวการ์ด ปุ่ม ของเดิมไม่หาย
for (const st of ["📞 นัดสัมภาษณ์", "✅ สัมภาษณ์ผ่าน"]) {
  cardFields = [{ name: "⚔️ กลุ่ม", value: "AKATSUKI" }, { name: st, value: "x\nพรุ่งนี้" }]; cardButtons = []; calls = [];
  r = await send({ ...f, charName: "ใหม่2", edit: true });
  assert.equal(r.status, 200, await r.clone().text());
  const patch = calls.find(([m]) => m === "PATCH")[2], e = patch.embeds[0];
  assert.equal(e.fields.filter((x) => x.name === st).length, 1);
  assert.equal(e.fields.filter((x) => x.name === "⚔️ กลุ่ม").length, 1);
  assert.equal(e.title, "✅ ใบสมัคร: ใหม่2"); assert.equal(e.color, 5);
  assert.deepEqual(patch.components, []); assert.equal(patch.content, "เดิม");
  // ตรวจแล้ว = ย้ายกลุ่มเองไม่ได้
  assert.equal((await send({ ...f, group: "KOKURYU", edit: true })).status, 409);
}
// ไม่ผ่าน = แก้ไม่ได้ (ส่งใบใหม่แทน)
cardFields = [{ name: "❌ ไม่ผ่าน", value: "x" }];
assert.equal((await send({ ...f, edit: true })).status, 409);
// หลังบ้าน: การ์ดที่ผู้สมัครแก้ = edited
const rows = [{ user_id: UID, at: 1, data: row.data, channel_id: "1", msg_id: "2" }, { user_id: "9", at: 1, data: row.data, channel_id: "1", msg_id: "3" }];
const cards = new Map([["2", { embeds: [{ footer: { text: "สมัครผ่าน kento.phuakphi.site · แก้ไขโดยผู้สมัคร" } }] }], ["3", { embeds: [{ footer: { text: "สมัครผ่าน kento.phuakphi.site" } }] }]]);
assert.deepEqual(kentoAdminList(rows, cards).map((x) => x.edited), [true, false]);
console.log("✓ แก้ใบสมัครผ่านทุกข้อ");
