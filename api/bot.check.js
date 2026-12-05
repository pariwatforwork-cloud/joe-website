// ทดสอบบอทอนุมัติเอง (autoApprove) ในเครื่อง: node bot.check.js
// เปิด wrangler dev เอง + GitHub/YouTube ปลอม = ไม่แตะ repo เว็บจริง ใช้ฐานข้อมูล --local เท่านั้น (ล้างคิวในเครื่องก่อนทดสอบ)
const assert = require("assert");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");

const MOCK = 8792, PORT = Number(process.env.PORT ?? 8788), REPO = "pariwatforwork-cloud/joe-website";
const API = `http://127.0.0.1:${PORT}`;
const b64 = (s) => Buffer.from(s).toString("base64");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

// ---- GitHub ปลอม: เก็บไฟล์ในหน่วยความจำ sha ไม่ตรง = 409 เหมือนของจริง ----
const files = new Map();
let shaN = 0;
const put = (p, content) => files.set(p, { content, sha: "sha" + ++shaN });
put("data.js", b64(fs.readFileSync(path.join(__dirname, "../data.js"), "utf8").replace(/\r\n/g, "\n")));
put("shops.json", b64(fs.readFileSync(path.join(__dirname, "../shops.json"), "utf8")));
const text = (p) => Buffer.from(files.get(p).content, "base64").toString("utf8");
const site = () => JSON.parse(text("data.js").match(/window\.DEFAULT_SITE = (\{[\s\S]*?\});\n\/\//)[1]);

// ---- YouTube ปลอม: หน้าช่อง + oEmbed ของเพลย์ลิสต์ ----
const CH = { goodchan: "UCgoodgoodgoodgoodgoodgo", thiefchan: "UCthiefthiefthiefthiefth", joeyhardyx: "UCeadLcKu_EN2MZfnzA27j6Q" };
const LISTS = { PLgoodgoodgood1: "goodchan", PLotherother01: "someoneelse" };

const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c)).on("end", () => {
    const u = new URL(req.url, "http://x");
    const gh = u.pathname.startsWith(`/repos/${REPO}/contents/`) && decodeURIComponent(u.pathname.slice(`/repos/${REPO}/contents/`.length));
    if (gh) {
      if (req.headers.authorization !== "Bearer test-token") return res.writeHead(401).end("{}");
      const f = files.get(gh);
      if (req.method === "GET") return f ? res.writeHead(200).end(JSON.stringify(f)) : res.writeHead(404).end("{}");
      const b = JSON.parse(body || "{}");
      if (f ? b.sha !== f.sha : b.sha) return res.writeHead(409).end("{}");
      if (req.method === "PUT") { put(gh, b.content); return res.writeHead(f ? 200 : 201).end("{}"); }
      if (req.method === "DELETE" && f) { files.delete(gh); return res.writeHead(200).end("{}"); }
      return res.writeHead(404).end("{}");
    }
    if (u.pathname === "/embed/@ttgood") { // TikTok ปลอม: หน้า embed ของช่อง + รูปโปรไฟล์
      const state = { source: { data: { "/embed/@ttgood": { userInfo: { uniqueId: "ttgood", nickname: "TT Good", avatarThumbUrl: `http://127.0.0.1:${MOCK}/ttav.png` }, videoList: [] } } } };
      return res.writeHead(200).end(`<script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify(state)}</script>`);
    }
    if (u.pathname === "/ttav.png") return res.writeHead(200).end(Buffer.from(PNG, "base64"));
    const handle = u.pathname.slice(2);
    if (u.pathname.startsWith("/@") && CH[handle]) {
      return res.writeHead(200).end(`<meta property="og:title" content="${handle} ch"><meta property="og:image" content="https://yt3.googleusercontent.com/${handle}=s900-c-k">"externalId":"${CH[handle]}"`);
    }
    if (u.pathname === "/oembed") {
      const list = new URL(u.searchParams.get("url")).searchParams.get("list");
      const owner = LISTS[list];
      return owner ? res.writeHead(200).end(JSON.stringify({ title: list, author_name: owner + " ch", author_url: "https://www.youtube.com/@" + owner })) : res.writeHead(404).end();
    }
    res.writeHead(404).end();
  });
}).listen(MOCK);

// ---- ฐานข้อมูลในเครื่อง ----
// SQL ผ่านไฟล์ ไม่ผ่าน --command (เครื่องหมาย " กับ | ในข้อมูลทำให้ shell ของ Windows ตัดคำสั่งผิด)
const SQL = path.join(require("os").tmpdir(), "bot-check.sql");
const d1 = (sql) => { fs.writeFileSync(SQL, sql); return JSON.parse(execSync(`npx wrangler d1 execute phuakphi --local --json --file "${SQL}"`, { cwd: __dirname, encoding: "utf8" })).at(-1).results; };
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

(async () => {
  execSync("npx wrangler d1 execute phuakphi --local --file schema.sql", { cwd: __dirname, stdio: "ignore" });
  d1("DELETE FROM applications; DELETE FROM shop_requests; DELETE FROM shop_images; DELETE FROM admin_log");
  const old = Date.now() - 10 * 60e3;
  const app = (id, at, data) => `INSERT INTO applications (id, data, user_id, user_name, ip, at) VALUES (${q(id)}, ${q(JSON.stringify(data))}, '1', 'tester', 'ip', ${at})`;
  const ch = (handle, extra = {}) => ({ handle: "@" + handle, id: CH[handle] ?? "UCnewnewnewnewnewnewnewn", ytName: handle + " ch", ytAvatar: "", name: handle, tagline: "สวัสดี",
    links: [{ label: "TikTok", url: "https://www.tiktok.com/@" + handle }], playlists: [{ title: "เกม | ภาค 1", id: "PLgoodgoodgood1" }], ...extra });
  const shop = (id, at, data) => `INSERT INTO shop_requests (id, data, image, image_mime, user_id, user_name, ip, at, shop_id) VALUES (${q(id)}, ${q(JSON.stringify(data))}, '', '', '1', 'tester', 'ip', ${at}, ${q(id)})`;
  const sd = (name, extra = {}) => ({ name, desc: "รับทำสกิน", links: [{ label: "เพจ", url: "https://www.facebook.com/" + name }], owner: { name: "tester", avatar: "" }, cats: ["skin"], ...extra });
  const S1 = "11111111-1111-4111-8111-111111111111", S2 = "22222222-2222-4222-8222-222222222222", S3 = "33333333-3333-4333-8333-333333333333";
  d1([
    app("a1", old + 1, ch("goodchan")),
    app("a2", old + 2, ch("thiefchan", { playlists: [{ title: "ขโมยมา", id: "PLotherother01" }] })),
    app("a3", old + 3, ch("joeyhardyx")),
    app("a4", Date.now(), ch("goodchan", { handle: "@newchan" })), // เพิ่งส่ง = ยังไม่ถึง 1 นาที
    app("a5", old + 3.5, { handle: "@ttgood", platform: "tiktok", id: "", ytName: "TT Good", ytAvatar: "", name: "ttgood", tagline: "ช่อง TikTok", links: [], playlists: [] }),
    shop(S1, old + 4, sd("goodshop")),
    `INSERT INTO shop_images (req_id, idx, image, mime) VALUES (${q(S1)}, 0, '${PNG}', 'image/png')`,
    shop(S2, old + 5, sd("casino", { desc: "เว็บบาคาร่า ฝากถอนไว" })),
    `INSERT INTO shop_images (req_id, idx, image, mime) VALUES (${q(S2)}, 0, '${PNG}', 'image/png')`,
    shop(S3, old + 6, sd("phish", { links: [{ label: "รับของ", url: "https://evil.example/login" }] })),
    `INSERT INTO shop_images (req_id, idx, image, mime) VALUES (${q(S3)}, 0, '${PNG}', 'image/png')`,
  ].join("; "));

  const dev = spawn("npx", ["wrangler", "dev", "--local", "--port", PORT, "--test-scheduled",
    "--var", `GITHUB_API:http://127.0.0.1:${MOCK}`, "--var", "GITHUB_TOKEN:test-token", "--var", `YOUTUBE:http://127.0.0.1:${MOCK}`, "--var", `TIKTOK:http://127.0.0.1:${MOCK}`],
  { cwd: __dirname, shell: true, stdio: ["ignore", "pipe", "pipe"] });
  let devLog = ""; dev.stdout.on("data", (c) => (devLog += c)); dev.stderr.on("data", (c) => (devLog += c));
  try {
    for (let i = 0; ; i++) { // รอ wrangler พร้อม
      if (await fetch(API + "/nope").then(() => true, () => false)) break;
      if (i > 120) throw new Error("wrangler dev ไม่ขึ้น\n" + devLog);
      await new Promise((r) => setTimeout(r, 500));
    }
    const tick = async () => assert.equal((await fetch(API + "/__scheduled?cron=*+*+*+*+*")).status, 200);
    for (let i = 0; i < 7; i++) await tick(); // คำขอเก่า 7 อัน = รอบละอัน

    // ช่อง: ตัวดีขึ้นเว็บ (รูปจาก YouTube) / เพลย์ลิสต์ของคนอื่น = รอแอดมิน / ซ้ำ = ลบใบสมัคร / เพิ่งส่ง = ยังไม่แตะ
    const chans = site().channels;
    const good = chans.find((c) => c.handle === "@goodchan");
    assert.ok(good, "goodchan ต้องขึ้นเว็บ");
    assert.equal(good.id, CH.goodchan);
    assert.equal(good.avatar, "https://yt3.googleusercontent.com/goodchan=s240-c-k");
    assert.deepEqual(good.playlists, [{ title: "เกม | ภาค 1", id: "PLgoodgoodgood1" }]);
    const tt = chans.find((c) => c.handle === "@ttgood"); // TikTok: บอทอนุมัติเอง รูปขึ้น avatars/ ของเว็บ
    assert.ok(tt, "ttgood ต้องขึ้นเว็บ");
    assert.equal(tt.platform, "tiktok");
    assert.equal(tt.id, undefined);
    assert.equal(tt.avatar, "https://phuakphi.site/avatars/ttgood-a5.png");
    assert.equal(files.get("avatars/ttgood-a5.png").content, PNG);
    assert.ok(!chans.some((c) => c.handle === "@thiefchan" || c.handle === "@newchan"));
    assert.equal(chans.filter((c) => c.handle === "@joeyhardyx").length, 1);
    assert.match(text("data.js"), /^\/\/ ข้อมูลทั้งหมดของเว็บ[\s\S]*window\.ADMIN_PASS = \{"salt":"[0-9a-f]{32}","hash":"[0-9a-f]{64}"\};\n$/);
    const apps = d1("SELECT id, data FROM applications ORDER BY at");
    assert.deepEqual(apps.map((r) => r.id), ["a2", "a4"]);
    assert.match(JSON.parse(apps[0].data).bot, /เพลย์ลิสต์ "ขโมยมา"/);
    assert.equal(JSON.parse(apps[1].data).bot, undefined);

    // ร้าน: ตัวดีขึ้นเว็บพร้อมรูป (ไม่มีหมายเหตุบอทติดไป) / คำพนัน + ลิงก์แปลก = รอแอดมิน
    const shops = JSON.parse(text("shops.json"));
    const gs = shops.find((s) => s.id === S1);
    assert.ok(gs, "goodshop ต้องขึ้นเว็บ");
    assert.deepEqual(gs.images, ["shops/11111111-0.png"]);
    assert.equal(gs.bot, undefined);
    assert.equal(files.get("shops/11111111-0.png").content, PNG);
    assert.ok(!shops.some((s) => s.id === S2 || s.id === S3));
    const held = d1("SELECT id, data FROM shop_requests ORDER BY at");
    assert.deepEqual(held.map((r) => r.id), [S2, S3]);
    assert.match(JSON.parse(held[0].data).bot, /คำต้องห้าม/);
    assert.match(JSON.parse(held[1].data).bot, /evil\.example/);
    assert.equal(d1(`SELECT count(*) AS n FROM shop_images WHERE req_id = ${q(S1)}`)[0].n, 0);

    // รอบต่อไป: ของที่รอแอดมินแล้วไม่ตรวจซ้ำ ไม่เขียนประวัติซ้ำ ไม่แตะไฟล์
    const logN = d1("SELECT count(*) AS n FROM admin_log")[0].n, sha = files.get("data.js").sha;
    await tick(); await tick();
    assert.equal(d1("SELECT count(*) AS n FROM admin_log")[0].n, logN);
    assert.equal(files.get("data.js").sha, sha);
    const log = d1("SELECT who, kind, text FROM admin_log ORDER BY id").map((r) => `${r.kind}: ${r.text}`);
    assert.equal(log.length, 7, log.join("\n"));
    console.log("bot.check ok\n" + log.join("\n"));
  } finally {
    dev.kill(); mock.close();
    if (process.platform === "win32") try { execSync(`taskkill /pid ${dev.pid} /T /F`, { stdio: "ignore" }); } catch {}
  }
})().catch((e) => { console.error(e); process.exit(1); });
