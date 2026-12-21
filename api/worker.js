// API หัวใจแฟนอาร์ต + ยอดเข้าชม (Cloudflare Worker + ฐานข้อมูล D1)
// เว็บ phuakphi.site เป็นไฟล์นิ่งบน GitHub Pages เลยเก็บตัวเลขเองไม่ได้ ตัวนี้เป็นที่เก็บกลาง
//   GET  /likes?voter=<id>       -> { counts: { "<src>": n }, mine: ["<src>"] }
//   POST /like  { src, voter, on } -> { src, n, on }
//   POST /view  { visitor }        -> { total, today }
//   GET /auth/login?return=<url>, /auth/callback, /auth/me, POST /auth/logout -> ล็อกอินด้วย Discord
//   POST /upload (form: file, gallery, style, nsfw) -> เข้าคิวรออนุมัติ (ต้องล็อกอิน Discord)
//   GET /uploads, GET|DELETE /uploads/<id>   -> หลังบ้าน (แอดมิน)
//   POST /shop (form: name, desc, links, image x5, edit?) -> โฆษณาร้านเข้าคิวรออนุมัติ / GET /my-shops -> ร้านของฉัน
//   GET /shop-requests, GET|DELETE /shop-requests/<id> -> หลังบ้าน
//   GET|PUT|DELETE /admin/gh/<path>          -> แอดมินที่ล็อกอิน Discord เขียนไฟล์แฟนอาร์ต/เพลงใน repo ผ่าน API
//   GET  /admin-log?before=<id>&kind=<k>     -> แอดมิน: ประวัติหลังบ้าน { log: [{ id, at, who, kind, text }] }
//   GET  /kento/slots                        -> ที่ว่างของกลุ่มที่จำกัดคน { AKATSUKI: { max, left }, ... }
//   GET  /kento/my                           -> ใบสมัครล่าสุดของฉัน { status: none|pending|call|ok|no|gone, data, feedback: { ช่อง: เหตุผล }, note, call }
//   GET  /kento/admin                        -> หลังบ้าน KENTO: ใบสมัครทั้งหมด + สถานะ (เฉพาะทีมงานในดิส) { apps, slots }
//   POST /kento/delete { uids: [...] }       -> หลังบ้าน KENTO: ลบใบสมัครที่เลือก (D1 + การ์ดในดิส) เฉพาะทีมงาน
//   GET  /frost/products, /frost/img/<id>, /frost/qr?price= -> ร้านเว็บ FROST: สินค้าที่เปิดขาย / รูปสินค้า / QR พร้อมเพย์ตามราคา
//   GET  /frost/my                           -> ออเดอร์ล่าสุดของฉัน + พ้อยสะสม { orders: [...], points, own: ยศที่มีอยู่ }
//   POST /frost/slip (multipart: image, ign, rank=รหัสสินค้า) -> รับสลิปเข้าคิว บอท Frost ตรวจกับ EasySlip แล้วส่งของในเกม
//        rank=topup + amount = เติมพ้อย / POST /frost/points/buy {product, ign} -> ใช้พ้อยซื้อของ
//   GET  /frost/queue, POST /frost/done|staff -> (บอท Frost, Bearer FROST_BOT_SECRET) ดึงคิว / แจ้งผล / ส่งรายชื่อทีมงาน
//   /frost/admin/me|products|orders|order|give|resend|test -> หลังบ้านร้าน (ทีมงาน) test = 🧪 ทดลองคำสั่งในเซิร์ฟจริง
//   POST /frost/link/start, GET /frost/link/poll?poll= -> ล็อกอินด้วยบัญชีมายคราฟ: ขอโค้ด 6 หลัก / รอผู้เล่นพิมพ์ /web <โค้ด> ในเกม
//   POST /frost/link/rank {uuid, name, ranks} -> (ปลั๊กอิน FrostLink) ยศในเกมของผู้เล่น ใช้คิดราคาอัปเกรดยศ
//   POST /frost/link {code, uuid, name}     -> (ปลั๊กอิน FrostLink, Bearer FROST_LINK_SECRET) ยืนยันโค้ดจากในเกม
//   POST /kento/apply (JSON)                -> ใบสมัคร KENTO ACADEMY (kento.phuakphi.site) โพสต์ลงห้อง 📥・ใบสมัคร ในดิส ให้ทีมงานกดอนุมัติ
//                                               { ..., edit: true } = แก้ใบตัวเองที่ยังรอตรวจ (แก้การ์ดเดิมในดิส ไม่โพสต์ใหม่)
// voter/visitor = รหัสสุ่มที่เบราว์เซอร์สร้างเก็บไว้เอง (ไม่ใช่ข้อมูลส่วนตัว)

const SITE = "https://phuakphi.site";
const ORIGINS = new Set([SITE, "https://www.phuakphi.site", "https://pariwatforwork-cloud.github.io", "http://localhost:8642",
  "https://kento.phuakphi.site", "http://localhost:8791", "https://frost.phuakphi.site", "http://localhost:8792"]);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LIMIT_PER_HOUR = 1000; // กันสคริปต์ปั๊มหัวใจ/ยอดวิว ต่อ IP (เผื่อหลายคนใช้เน็ตเดียวกัน เช่น ที่โรงเรียน)

const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10); // เวลาไทย

const json = (data, status, origin) => new Response(status === 204 ? null : JSON.stringify(data), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  },
});

// รูปที่มีอยู่จริงบนเว็บเท่านั้นที่กดหัวใจได้ (กันคนยิงชื่อมั่ว ๆ เข้าฐานข้อมูล)
async function knownSrc() {
  const lists = await Promise.all([...GALLERIES].map((f) =>
    fetch(`${SITE}/${f}`, { cf: { cacheTtl: 300, cacheEverything: true } }).then((r) => (r.ok ? r.json() : [])).catch(() => [])));
  return new Set(lists.flat().map((f) => f?.src).filter(Boolean));
}

// แฮชของ IP (ไม่เก็บ IP จริง)
async function ipHash(env, request, extra = "") {
  const ip = request.headers.get("CF-Connecting-IP") ?? "?";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.SALT ?? ""}|${ip}|${extra}`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// นับจำนวนครั้งต่อ IP ต่อชั่วโมง
async function overLimit(env, request) {
  const hour = Math.floor(Date.now() / 3600e3);
  const key = await ipHash(env, request, hour);
  const row = await env.DB.prepare("INSERT INTO rate (key, n, hour) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(key, hour).first();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM rate WHERE hour < ?").bind(hour - 1).run(); // ล้างของเก่าเป็นระยะ
  return row.n > LIMIT_PER_HOUR;
}

// ---- ส่งแฟนอาร์ตผ่านเว็บ: เข้าคิวรอแอดมินอนุมัติก่อน ไม่ขึ้นเว็บทันที (กันรูปสแปม/รูปไม่เหมาะสม) ----
// fanart-show.json = "อวดผลงาน" รูปวาดอะไรก็ได้ของคนในคอมมู (ต้องตรงกับ GALLERY_NAMES ใน admin.html)
const GALLERIES = new Set(["fanart.json", "fanart-earth.json", "fanart-show.json"]);
// แนวรูป (ต้องตรงกับ ART_STYLES ใน site.js) ไม่เลือก/ส่งมั่ว = "other"
const ART_STYLES = new Set(["anime", "chibi", "realistic", "pixel", "minecraft", "sketch", "3d", "other"]);
const UPLOAD_MAX = 1400 * 1024; // base64 แล้วยังไม่เกินขนาดแถวของ D1 (2MB) หน้าเว็บย่อรูปให้ก่อนส่งอยู่แล้ว
const UPLOADS_PER_HOUR = 5; // ต่อ IP
const QUEUE_MAX = 200; // คิวเต็ม = ไม่รับเพิ่มจนกว่าแอดมินจะเคลียร์
// เช็กไบต์หัวไฟล์จริง ไม่เชื่อนามสกุล/ชนิดที่เบราว์เซอร์บอก
const sniff = (b) =>
  b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? "image/png"
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? "image/jpeg"
  : b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 ? "image/gif"
  : String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP" ? "image/webp"
  : "";
const toB64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// ---- ล็อกอินด้วย Discord ----
// ตั้งค่าใน Cloudflare: DISCORD_CLIENT_ID (wrangler.toml), DISCORD_CLIENT_SECRET + GITHUB_TOKEN (wrangler secret), ADMIN_IDS = Discord ID แอดมินคั่นด้วยจุลภาค
const SESSION_MS = 30 * 864e5;
const REPO = "pariwatforwork-cloud/joe-website";
const discordApi = (env) => env.DISCORD_API ?? "https://discord.com/api"; // เปลี่ยนได้เฉพาะตอนทดสอบในเครื่อง (api.check.js)
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const bearer = (request) => (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
const adminIds = (env) => new Set(String(env.ADMIN_IDS ?? "").split(/[\s,]+/).filter(Boolean));
const SESSION_RX = /^[0-9a-f]{64}$/;

async function sessionUser(request, env) {
  const token = bearer(request);
  if (!SESSION_RX.test(token)) return null;
  const row = await env.DB.prepare("SELECT user_id, name, avatar FROM sessions WHERE token = ? AND exp > ?").bind(await sha(token), Date.now()).first();
  return row && { id: row.user_id, name: row.name, avatar: row.avatar, admin: adminIds(env).has(row.user_id) };
}

// ลิงก์กลับต้องเป็นเว็บเราเท่านั้น (กันคนใช้ระบบล็อกอินเราส่ง session ไปเว็บอื่น)
const safeReturn = (s) => { try { const u = new URL(s); return ORIGINS.has(u.origin) ? u : null; } catch { return null; } };
const backTo = (ret, frag) => {
  const u = new URL(ret);
  const to = u.hash.slice(1);
  u.hash = frag + (to && !to.startsWith("login") ? "&to=" + encodeURIComponent(to) : "");
  return Response.redirect(u.toString(), 302);
};

async function authLogin(request, env, url) {
  const ret = safeReturn(url.searchParams.get("return") ?? "");
  if (!ret || !env.DISCORD_CLIENT_ID) return new Response("login not available", { status: 400 });
  const state = randomHex(16);
  await env.DB.prepare("INSERT INTO oauth_state (state, ret, at) VALUES (?, ?, ?)").bind(state, ret.toString(), Date.now()).run();
  await env.DB.prepare("DELETE FROM oauth_state WHERE at < ?").bind(Date.now() - 600e3).run();
  const q = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: "code", scope: "identify",
    redirect_uri: url.origin + "/auth/callback", state, prompt: "none" });
  return Response.redirect("https://discord.com/oauth2/authorize?" + q, 302);
}

async function authCallback(request, env, url) {
  const state = url.searchParams.get("state") ?? "";
  // state ใช้ได้ครั้งเดียว ภายใน 10 นาที
  const row = await env.DB.prepare("DELETE FROM oauth_state WHERE state = ? AND at > ? RETURNING ret").bind(state, Date.now() - 600e3).first();
  if (!row) return new Response("ลิงก์ล็อกอินหมดอายุ กลับไปกดล็อกอินใหม่อีกครั้ง", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const code = url.searchParams.get("code");
  if (!code) return backTo(row.ret, "login-error=cancel"); // กดยกเลิกที่หน้า Discord

  const tok = await fetch(discordApi(env) + "/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET ?? "",
      grant_type: "authorization_code", code, redirect_uri: url.origin + "/auth/callback" }),
  });
  if (!tok.ok) { console.error("discord token", tok.status, await tok.text()); return backTo(row.ret, "login-error=discord"); }
  const { access_token } = await tok.json();
  const me = await fetch(discordApi(env) + "/users/@me", { headers: { Authorization: "Bearer " + access_token } });
  if (!me.ok) return backTo(row.ret, "login-error=discord");
  const u = await me.json();
  if (!/^\d{5,25}$/.test(u.id ?? "")) return backTo(row.ret, "login-error=discord");

  const name = String(u.global_name || u.username || "Discord").slice(0, 60);
  const avatar = u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64`
    : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`;
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.prepare("INSERT INTO sessions (token, user_id, name, avatar, at, exp) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(await sha(token), u.id, name, avatar, now, now + SESSION_MS).run();
  if (Math.random() < 0.05) await env.DB.prepare("DELETE FROM sessions WHERE exp < ?").bind(now).run();
  return backTo(row.ret, "login=" + token); // token อยู่หลัง # = ไม่ถูกส่งไปเซิร์ฟเวอร์ไหน หน้าเว็บอ่านแล้วลบออกจากแถบที่อยู่ทันที
}

// แอดมินที่ล็อกอินด้วย Discord ไม่มี GitHub token ในมือ: API เขียน repo ให้แทน เฉพาะไฟล์แฟนอาร์ต/เพลงเท่านั้น
// เฉพาะไฟล์รูปใน fanart/ และไฟล์เสียงใน music/ (กันใครได้ session แอดมินไปแล้วอัปไฟล์ .html/.js มาหลอกคนบนโดเมนเรา)
const GH_PATH = /^(sponsors\/[\w.\-]+\.(png|jpe?g|gif|webp)|sponsors\.json|avatars\/[\w.\-]+\.(png|jpe?g|gif|webp)|shops\/[\w.\-]+\.(png|jpe?g|gif|webp)|shops\.json|data\.js|fanart\.json|fanart-earth\.json|fanart-show\.json|music\.json|verified\.json|fanart\/[\w.\-]+\.(png|jpe?g|gif|webp)|music\/[\w.\-]+\.(mp3|m4a|ogg|wav))$/i;
// data.js เป็นสคริปต์ที่ทุกหน้ารัน: ห้ามเชื่อเนื้อไฟล์จากหลังบ้านตรง ๆ แยกเอาเฉพาะข้อมูล JSON แล้วเขียนไฟล์ใหม่เอง
// (ใครได้ session แอดมินไปก็แทรกโค้ดใส่เว็บไม่ได้) คืน body ใหม่สำหรับ GitHub หรือ null ถ้าผิดรูปแบบ
const fromB64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(String(s ?? "").replace(/\s/g, "")), (c) => c.charCodeAt(0)));
// แยกข้อมูลออกจากเนื้อไฟล์ data.js: { site, pass } หรือ null ถ้าผิดรูปแบบ (ใช้ทั้งตอนแอดมินบันทึกและตอนบอทเพิ่มช่อง)
function parseDataJs(text) {
  try {
    const m = text.replace(/\r\n/g, "\n").match(/window\.DEFAULT_SITE = (\{[\s\S]*\});\n[\s\S]*?window\.ADMIN_PASS = (null|\{[^\n]*\});\s*$/);
    if (!m) return null;
    const site = JSON.parse(m[1]);
    const pass = JSON.parse(m[2]);
    if (!site || typeof site !== "object" || !Array.isArray(site.channels)) return null;
    if (pass !== null && !(/^[0-9a-f]{32}$/.test(pass.salt) && /^[0-9a-f]{64}$/.test(pass.hash))) return null;
    return { site, pass };
  } catch { return null; }
}
const dataJsText = ({ site, pass }) => "// ข้อมูลทั้งหมดของเว็บ: แก้ที่หน้า admin.html แล้วกด 💾 บันทึก\n"
  + "window.DEFAULT_SITE = " + JSON.stringify(site, null, 2) + ";\n"
  + "// รหัสหลังบ้าน (เก็บแค่แฮช ไม่ใช่รหัสจริง) ลืมรหัส = ลบ 2 บรรทัดนี้แล้วตั้งใหม่ในหลังบ้าน\n"
  + "window.ADMIN_PASS = " + JSON.stringify(pass && { salt: pass.salt, hash: pass.hash }) + ";\n";
function cleanDataJs(raw) {
  try {
    const req = JSON.parse(raw);
    const parsed = parseDataJs(fromB64(req.content));
    if (!parsed) return null;
    return JSON.stringify({ message: String(req.message ?? "หลังบ้าน: บันทึก data.js").slice(0, 200), sha: req.sha,
      content: toB64(new TextEncoder().encode(dataJsText(parsed))) });
  } catch { return null; }
}

// ---- ประวัติหลังบ้าน (admin_log): คนส่งแฟนอาร์ต/สมัครช่อง/ลงร้าน + แอดมินอนุมัติ/ไม่ผ่าน/แก้/บันทึก ----
// kind: fanart | channel | shop | admin  เก็บล่าสุดราว ๆ LOG_KEEP แถว เขียนไม่สำเร็จ = ข้ามไป (งานหลักต้องไม่พังเพราะประวัติ)
const LOG_KEEP = 3000;
async function logEvent(env, who, kind, text) {
  try {
    await env.DB.prepare("INSERT INTO admin_log (at, who, kind, text) VALUES (?, ?, ?, ?)")
      .bind(Date.now(), String(who ?? "").slice(0, 60), kind, String(text ?? "").slice(0, 300)).run();
    if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM admin_log WHERE id <= (SELECT max(id) FROM admin_log) - ?").bind(LOG_KEEP).run();
  } catch (e) { console.error("admin_log", e); }
}
const logKind = (path) => /^fanart/.test(path) ? "fanart" : /^(data\.js|verified\.json)$/.test(path) ? "channel" : /^shops/.test(path) ? "shop" : "admin";
// ชื่อแอดมินที่ทำรายการ (ล็อกอิน Discord = ชื่อ Discord / ใช้ GitHub token = ไม่รู้ชื่อ)
const adminName = async (request, env) => (await sessionUser(request, env))?.name ?? "แอดมิน (GitHub token)";

async function ghProxy(request, env, path, allow, user) {
  if (!GH_PATH.test(path) || !["GET", "PUT", "DELETE"].includes(request.method)) return json({ error: "ไม่อนุญาต" }, 403, allow);
  if (Number(request.headers.get("Content-Length") ?? 0) > 30e6) return json({ error: "ไฟล์ใหญ่เกินไป" }, 413, allow);
  if (!env.GITHUB_TOKEN) return json({ error: "ยังไม่ได้ตั้ง GITHUB_TOKEN ใน Cloudflare" }, 503, allow);
  let body = request.method === "GET" ? undefined : await request.text();
  if (path === "data.js" && body !== undefined) {
    if (request.method !== "PUT" || !(body = cleanDataJs(body))) return json({ error: "data.js ผิดรูปแบบ" }, 400, allow);
  }
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: request.method,
    body,
    headers: { Authorization: "Bearer " + env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "phuakphi-api",
      "Content-Type": "application/json", "Cache-Control": "no-cache" },
  });
  // บันทึกประวัติเฉพาะไฟล์ข้อมูล (.json / data.js) ไฟล์รูป/เพลงเป็นส่วนหนึ่งของงานเดียวกันอยู่แล้ว ไม่ต้องรก
  if (r.ok && request.method !== "GET" && /\.(json|js)$/.test(path)) {
    let msg = ""; try { msg = JSON.parse(body ?? "{}").message ?? ""; } catch {}
    await logEvent(env, user.name, logKind(path), String(msg).replace(/^หลังบ้าน:\s*/, "") || `${request.method === "DELETE" ? "ลบ" : "แก้"} ${path}`);
  }
  return new Response(await r.text(), { status: r.status, headers: json(null, 204, allow).headers });
}

// แอดมิน = ล็อกอิน Discord ด้วยบัญชีที่อยู่ใน ADMIN_IDS หรือถือ GitHub token ที่เขียน repo เว็บได้ (แบบเดิม)
async function isAdmin(request, env) {
  const token = bearer(request);
  if (!token) return false;
  if (SESSION_RX.test(token)) return !!(await sessionUser(request, env))?.admin;
  const r = await fetch(`https://api.github.com/repos/${REPO}`, {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "phuakphi-api" },
  });
  return r.ok && (await r.json()).permissions?.push === true;
}

async function upload(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  // เช็กขนาดก่อนอ่านทั้งก้อน (กันยิงไฟล์ยักษ์ให้ worker อ่านจนหน่วง)
  if (Number(request.headers.get("Content-Length") ?? 0) > UPLOAD_MAX + 64 * 1024) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const artist = user.name.slice(0, 60); // ชื่อคนวาด = ชื่อบัญชี Discord ที่ล็อกอิน (แอดมินแก้ได้ตอนอนุมัติ)
  const gallery = String(form?.get("gallery") ?? "");
  const style = ART_STYLES.has(String(form?.get("style"))) ? String(form.get("style")) : "other";
  const nsfw = form?.get("nsfw") === "1" ? 1 : 0; // คนส่งติ๊กเอง แอดมินแก้ได้ตอนอนุมัติ
  if (!file || typeof file === "string" || !artist || !GALLERIES.has(gallery)) return json({ error: "ใส่รูปและเลือกแกลเลอรีให้ครบ" }, 400, allow);
  if (file.size > UPLOAD_MAX) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) return json({ error: "รองรับเฉพาะรูป png, jpg, gif, webp" }, 415, allow);

  const ip = await ipHash(env, request);
  const now = Date.now();
  // นับต่อบัญชี Discord และต่อ IP (กันคนสลับหลายบัญชี)
  const { mine, all } = await env.DB.prepare("SELECT (SELECT count(*) FROM uploads WHERE (ip = ? OR user_id = ?) AND at > ?) AS mine, (SELECT count(*) FROM uploads) AS all_")
    .bind(ip, user.id, now - 3600e3).first().then((r) => ({ mine: r.mine, all: r.all_ }));
  if (mine >= UPLOADS_PER_HOUR) return json({ error: "ส่งได้ชั่วโมงละ 5 รูป รอสักพักนะ" }, 429, allow);
  if (all >= QUEUE_MAX) return json({ error: "คิวรอตรวจเต็มแล้ว ลองใหม่ภายหลังนะ" }, 503, allow);

  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO uploads (id, gallery, artist, mime, data, ip, at, user_id, user_name, style, nsfw) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, gallery, artist, mime, toB64(bytes), ip, now, user.id, user.name, style, nsfw).run();
  await logEvent(env, user.name, "fanart", `ส่งแฟนอาร์ตเข้าคิว (${gallery}${nsfw ? ", NSFW" : ""}) วาดโดย ${artist}`);
  return json({ ok: true, id }, 200, allow);
}

// ---- สมัครเอาช่องยูทูปมาลงเว็บ: เข้าคิวรอแอดมินอนุมัติ (ต้องล็อกอิน Discord) ----
const APPLY_PER_DAY = 3; // ต่อบัญชี/IP
const APPLY_QUEUE_MAX = 50;
const AVATAR_MAX = 400 * 1024;
// บรรทัดละ 1 อัน: "ชื่อ | ลิงก์" หรือวางลิงก์เฉย ๆ ก็ได้ (คนส่วนใหญ่ไม่ใส่ | หรือไม่ใส่ https://)
// หาลิงก์ในบรรทัด: https://... ก่อน แล้วค่อยโดเมนเปล่า (facebook.com/x) / http:// = เปลี่ยนเป็น https:// / ข้อความก่อนลิงก์ = ชื่อ
const linkLine = (l) => {
  const m = l.match(/https?:\/\/\S+/i) ?? l.match(/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/?#]\S*)?/i);
  if (!m) { const i = l.indexOf("|"); return i < 0 ? ["", l] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; } // เช่น ID เพลย์ลิสต์
  const url = /^https?:\/\//i.test(m[0]) ? m[0].replace(/^http:/i, "https:") : "https://" + m[0];
  return [l.slice(0, m.index).replace(/[\s|:：\-–—=>]+$/u, "").trim(), url];
};
const lines = (s, max) => String(s ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, max).map(linkLine);
// ดึง Channel ID / ชื่อ / รูปจากหน้าช่องจริง = ยืนยันว่าช่องมีอยู่จริง และคนสมัครไม่ต้องหา UC... เอง
async function lookupChannel(handle, env) {
  const r = await fetch(`${env.YOUTUBE ?? "https://www.youtube.com"}/${handle}`, { headers: { "Accept-Language": "th,en" } }).catch(() => null);
  if (!r?.ok) return null;
  const html = await r.text();
  const id = html.match(/"externalId":"(UC[\w-]{22})"/)?.[1];
  const meta = (p) => html.match(new RegExp(`<meta property="og:${p}" content="([^"]*)"`))?.[1] ?? "";
  const avatar = meta("image").replace(/=s\d+-/, "=s240-");
  return id && { id, name: meta("title"), avatar: /^https:\/\/yt3\.(googleusercontent|ggpht)\.com\//.test(avatar) ? avatar : "" };
}
// ปุ่ม "ดึงเพลย์ลิสต์": อ่านแท็บเพลย์ลิสต์ของช่อง (ไม่มี API key) แต่ละอันเป็น lockupViewModel ที่มี title + contentId
// shortcut: ได้แค่ชุดแรกที่หน้าโหลดมา (~30 อัน) ถ้า YouTube เปลี่ยนหน้าเว็บ = ได้ [] แล้วคนพิมพ์เองเหมือนเดิม
async function channelPlaylists(handle, env) {
  const r = await fetch(`${env.YOUTUBE ?? "https://www.youtube.com"}/${handle}/playlists`, { headers: { "Accept-Language": "th,en" } }).catch(() => null);
  if (!r?.ok) return null;
  const out = [];
  for (const c of (await r.text()).split('"lockupViewModel":{').slice(1)) {
    const id = c.match(/"contentId":"([\w-]{10,64})"/)?.[1], t = c.match(/"lockupMetadataViewModel":\{"title":\{"content":("(?:[^"\\]|\\.)*")/)?.[1];
    if (!id || !t || !c.includes("LOCKUP_CONTENT_TYPE_PLAYLIST") || out.some((p) => p.id === id)) continue;
    try { out.push({ title: JSON.parse(t).slice(0, 80), id }); } catch {}
  }
  return out.slice(0, 30);
}

// ช่อง TikTok: อ่านหน้า embed ของช่อง (กรอบโปรไฟล์ที่ TikTok ให้เว็บอื่นฝัง ไม่ต้องมี key) ได้ชื่อ + ลิงก์รูปโปรไฟล์ + คลิปล่าสุด ~10 คลิป
// shortcut: TikTok ให้แค่คลิปล่าสุดชุดแรก (ดึงทั้งช่องต้องใช้ API ที่มีลายเซ็น) ถ้า TikTok เปลี่ยนหน้า embed = หาช่องไม่เจอ/ไม่มีคลิป
// เก็บผลไว้ใน cache 30 นาที (หน้าช่องบนเว็บเรียกทุกครั้งที่มีคนเปิด)
async function tiktokProfile(handle, env) {
  const key = new Request("https://cache.phuakphi/tiktok/" + handle.toLowerCase());
  const hit = await caches.default.match(key).catch(() => null);
  if (hit) return hit.json();
  const r = await fetch(`${env.TIKTOK ?? "https://www.tiktok.com"}/embed/${handle}`, { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "th,en" } }).catch(() => null);
  let out = null;
  try {
    const state = JSON.parse((await r.text()).match(/<script id="__FRONTITY_CONNECT_STATE__"[^>]*>([\s\S]*?)<\/script>/)[1]);
    const d = Object.values(state.source.data).find((x) => x?.userInfo);
    const u = d.userInfo;
    if (String(u.uniqueId).toLowerCase() === handle.slice(1).toLowerCase()) out = {
      name: String(u.nickname ?? "").slice(0, 60),
      avatarUrl: /^https:\/\/[\w.-]+\.(tiktokcdn|tiktokcdn-us|tiktokcdn-eu)\.com\//.test(u.avatarThumbUrl ?? "") || (env.TIKTOK && String(u.avatarThumbUrl).startsWith(env.TIKTOK)) ? u.avatarThumbUrl : "", // env.TIKTOK = TikTok ปลอมตอนทดสอบ
      videos: (d.videoList ?? []).filter((v) => /^\d{10,25}$/.test(v?.id)).slice(0, 30).map((v) => ({ id: v.id, desc: String(v.desc ?? "").slice(0, 150) })),
    };
  } catch {} // หน้าไม่มีข้อมูล = ไม่มีช่องนี้ (หรือ TikTok เปลี่ยนหน้าเว็บ)
  if (out) await caches.default.put(key, new Response(JSON.stringify(out), { headers: { "Cache-Control": "max-age=1800" } })).catch(() => {});
  return out;
}
// ดาวน์โหลดรูปโปรไฟล์ TikTok มาเก็บเอง (ลิงก์ของ TikTok หมดอายุ) ได้ { mime, b64 } หรือ null
async function tiktokAvatar(url) {
  const r = url && await fetch(url).catch(() => null);
  const bytes = r?.ok && new Uint8Array(await r.arrayBuffer());
  const mime = bytes && bytes.length <= AVATAR_MAX && sniff(bytes);
  return mime ? { mime, b64: toB64(bytes) } : null;
}
async function lookupTikTok(handle, env) {
  const p = await tiktokProfile(handle, env);
  return p && { id: "", name: p.name, avatar: "", avatarUrl: p.avatarUrl };
}

async function apply(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  if (Number(request.headers.get("Content-Length") ?? 0) > AVATAR_MAX + 64 * 1024) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const form = await request.formData().catch(() => null);
  const f = (k, max) => String(form?.get(k) ?? "").trim().slice(0, max);
  const tiktok = f("platform", 20) === "tiktok" || /tiktok\.com/i.test(f("handle", 200)); // วางลิงก์ TikTok มา = ช่อง TikTok
  const handle = "@" + (f("handle", 200).match(/@([\w.\-]{3,30})/)?.[1] ?? f("handle", 200).replace(/^@/, ""));
  if (!/^@[\w.\-]{3,30}$/.test(handle)) return json({ error: `ใส่ลิงก์ช่องแบบ ${tiktok ? "tiktok.com" : "youtube.com"}/@ชื่อช่อง หรือ @ชื่อช่อง` }, 400, allow);

  const ip = await ipHash(env, request);
  const now = Date.now();
  const r = await env.DB.prepare("SELECT (SELECT count(*) FROM applications WHERE (ip = ? OR user_id = ?) AND at > ?) AS mine, (SELECT count(*) FROM applications) AS all_")
    .bind(ip, user.id, now - 864e5).first();
  if (r.mine >= APPLY_PER_DAY) return json({ error: "สมัครได้วันละ 3 ครั้ง รอพรุ่งนี้นะ" }, 429, allow);
  if (r.all_ >= APPLY_QUEUE_MAX) return json({ error: "คิวเต็มแล้ว ลองใหม่ภายหลังนะ" }, 503, allow);

  const yt = await (tiktok ? lookupTikTok : lookupChannel)(handle, env);
  if (!yt) return json({ error: `หาช่อง ${handle} ใน ${tiktok ? "TikTok" : "YouTube"} ไม่เจอ เช็กลิงก์อีกทีนะ` }, 404, allow);

  let avatar = "", mime = "";
  const file = form.get("avatar");
  if (file && typeof file !== "string" && file.size) {
    if (file.size > AVATAR_MAX) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
    const bytes = new Uint8Array(await file.arrayBuffer());
    mime = sniff(bytes);
    if (!mime) return json({ error: "รูปต้องเป็น png, jpg, gif, webp" }, 415, allow);
    avatar = toB64(bytes);
  }
  // ไม่อัปรูปเอง = ดาวน์โหลดรูปโปรไฟล์จาก TikTok มาเก็บแทน (ลิงก์ของ TikTok หมดอายุ เลยต้องเก็บตัวรูป)
  if (tiktok && !avatar) {
    const a = await tiktokAvatar(yt.avatarUrl);
    if (!a) return json({ error: "ดึงรูปโปรไฟล์จาก TikTok ไม่ได้ อัปรูปเองแทนนะ" }, 400, allow);
    [avatar, mime] = [a.b64, a.mime];
  }
  const data = {
    ...(tiktok && { platform: "tiktok" }),
    handle, id: yt.id, ytName: yt.name, ytAvatar: yt.avatar,
    name: f("name", 60) || yt.name.slice(0, 60),
    tagline: f("tagline", 300),
    links: lines(form.get("links"), 10).map(([label, url]) => ({ label: label.slice(0, 40) || "ลิงก์", url: url.slice(0, 300) }))
      .filter((l) => /^https:\/\/\S+$/i.test(l.url)),
    playlists: tiktok ? [] : lines(form.get("playlists"), 30).map(([title, url]) => ({ title: title.slice(0, 80) || "เพลย์ลิสต์", id: (url.match(/[?&]list=([\w-]{10,64})/) ?? url.match(/^([\w-]{10,64})$/))?.[1] ?? "" }))
      .filter((p) => p.id),
  };
  await env.DB.prepare("INSERT INTO applications (id, data, avatar, avatar_mime, user_id, user_name, ip, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), JSON.stringify(data), avatar, mime, user.id, user.name, ip, now).run();
  await logEvent(env, user.name, "channel", `สมัครลงช่อง ${data.name} (${handle})`);
  return json({ ok: true, name: data.name }, 200, allow);
}

// ---- ลงโฆษณาร้าน: เข้าคิวรอแอดมินอนุมัติ (ต้องล็อกอิน Discord) อนุมัติ = หลังบ้านเขียนรูปลง shops/ + เพิ่มใน shops.json ----
// รูปได้สูงสุด 5 รูป (shop_images) เจ้าของร้านแก้โฆษณาได้: form "edit" = id ร้าน (shop_owners) ไม่ส่งรูป = ใช้รูปเดิม
// แก้คำขอที่ยังรอตรวจ = เขียนทับคำขอเดิม / แก้ร้านที่ขึ้นเว็บแล้ว = เข้าคิวใหม่รออนุมัติ (shop_id = ร้านเดิม)
const SHOP_PER_DAY = 2; // ต่อบัญชี/IP
const SHOP_QUEUE_MAX = 50;
const SHOP_IMAGES = 5;
// หมวดหมู่ร้าน (ต้องตรงกับ SHOP_CATS ใน index.html) เลือกได้ 1-3 หมวด ไม่เลือก = อื่น ๆ
const SHOP_CATS = new Set(["map", "skin", "art", "music", "video", "model", "anim", "figura", "other"]);
// เวอร์ชันของโปรเจค (ต้องตรงกับ PROJECT_CATS ใน index.html) เลือกได้ทั้งคู่ ไม่เลือก = ไม่มีป้าย
const PROJECT_CATS = new Set(["bedrock", "java"]);
async function shop(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  if (Number(request.headers.get("Content-Length") ?? 0) > SHOP_IMAGES * UPLOAD_MAX + 64 * 1024) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const form = await request.formData().catch(() => null);
  const f = (k, max) => String(form?.get(k) ?? "").trim().slice(0, max);
  const project = f("kind", 10) === "project"; // หน้าโปรเจค (ไม่มีหมวดหมู่ร้าน) / อย่างอื่น = ร้านค้า
  const data = {
    name: f("name", 60), desc: f("desc", 400),
    links: lines(form?.get("links"), 5).map(([label, url]) => ({ label: label.slice(0, 30) || (project ? "เปิดดู" : "ไปที่ร้าน"), url: url.slice(0, 300) }))
      .filter((l) => /^https:\/\/\S+$/i.test(l.url)),
    owner: { name: user.name, avatar: user.avatar }, // โปรไฟล์ Discord คนโพส โชว์บนการ์ดร้าน
  };
  const cats = [...new Set(form?.getAll("cat").map(String).filter((c) => (project ? PROJECT_CATS : SHOP_CATS).has(c)) ?? [])].slice(0, 3);
  if (project) { data.kind = "project"; data.cats = cats; }
  else data.cats = cats.length ? cats : ["other"];
  if (!data.name || !data.desc || !data.links.length) return json({ error: "ใส่ชื่อร้าน รายละเอียด และลิงก์ร้าน (เช่น facebook.com/ร้าน) อย่างน้อย 1 อัน" }, 400, allow);
  const files = form.getAll("image").filter((x) => typeof x !== "string" && x.size);
  if (files.length > SHOP_IMAGES) return json({ error: "ใส่รูปได้สูงสุด 5 รูป" }, 400, allow);
  const imgs = [];
  for (const file of files) {
    if (file.size > UPLOAD_MAX) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const mime = sniff(bytes);
    if (!mime) return json({ error: "รูปต้องเป็น png, jpg, gif, webp" }, 415, allow);
    imgs.push([toB64(bytes), mime]);
  }

  const edit = f("edit", 64);
  let reqId = null, shopId = null;
  if (edit) {
    if (!ID.test(edit)) return json({ error: "ไม่พบร้านนี้" }, 400, allow);
    const row = await env.DB.prepare("SELECT id, shop_id FROM shop_requests WHERE user_id = ? AND (id = ? OR shop_id = ?)").bind(user.id, edit, edit).first();
    if (row) [reqId, shopId] = [row.id, row.shop_id ?? row.id];
    else if (await env.DB.prepare("SELECT 1 FROM shop_owners WHERE shop_id = ? AND user_id = ?").bind(edit, user.id).first()) shopId = edit;
    else return json({ error: "แก้ได้เฉพาะร้านของตัวเองนะ" }, 403, allow);
  }
  const db = [];
  if (reqId) {
    db.push(env.DB.prepare("UPDATE shop_requests SET data = ?, user_name = ? WHERE id = ?").bind(JSON.stringify(data), user.name, reqId));
  } else {
    if (!shopId && !imgs.length) return json({ error: "ใส่รูปร้านหรือรูปโปรโมทด้วยนะ" }, 400, allow);
    const ip = await ipHash(env, request);
    const now = Date.now();
    const r = await env.DB.prepare("SELECT (SELECT count(*) FROM shop_requests WHERE (ip = ? OR user_id = ?) AND at > ?) AS mine, (SELECT count(*) FROM shop_requests) AS all_")
      .bind(ip, user.id, now - 864e5).first();
    // แก้ร้านที่ขึ้นเว็บแล้วไม่นับโควตา (ร้านหนึ่งมีคำขอรอตรวจได้แค่อันเดียว)
    if (!shopId && r.mine >= SHOP_PER_DAY) return json({ error: "ส่งโฆษณาได้วันละ 2 ครั้ง รอพรุ่งนี้นะ" }, 429, allow);
    if (r.all_ >= SHOP_QUEUE_MAX) return json({ error: "คิวเต็มแล้ว ลองใหม่ภายหลังนะ" }, 503, allow);
    reqId = crypto.randomUUID();
    if (!shopId) {
      shopId = reqId;
      db.push(env.DB.prepare("INSERT INTO shop_owners (shop_id, user_id) VALUES (?, ?)").bind(shopId, user.id));
    }
    db.push(env.DB.prepare("INSERT INTO shop_requests (id, data, image, image_mime, user_id, user_name, ip, at, shop_id) VALUES (?, ?, '', '', ?, ?, ?, ?, ?)")
      .bind(reqId, JSON.stringify(data), user.id, user.name, ip, now, shopId));
  }
  if (imgs.length) {
    db.push(env.DB.prepare("DELETE FROM shop_images WHERE req_id = ?").bind(reqId),
      env.DB.prepare("UPDATE shop_requests SET image = '', image_mime = '' WHERE id = ?").bind(reqId),
      ...imgs.map(([b64, mime], i) => env.DB.prepare("INSERT INTO shop_images (req_id, idx, image, mime) VALUES (?, ?, ?, ?)").bind(reqId, i, b64, mime)));
  }
  await env.DB.batch(db);
  await logEvent(env, user.name, "shop", (data.kind ? (edit ? "ขอแก้โปรเจค " : "ลงโปรเจค ") : edit ? "ขอแก้ร้าน " : "ลงโฆษณาร้าน ") + data.name + ` (${imgs.length ? imgs.length + " รูป" : "ใช้รูปเดิม"})`);
  return json({ ok: true, name: data.name, id: shopId, edit: !!edit }, 200, allow);
}

// ร้านของคนที่ล็อกอิน: คำขอที่ยังรอตรวจ + id ร้านที่เป็นเจ้าของ (รายละเอียดร้านที่ขึ้นเว็บแล้วอยู่ใน shops.json)
async function myShops(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  const [pending, owned] = await env.DB.batch([
    env.DB.prepare("SELECT r.id, COALESCE(r.shop_id, r.id) AS shop_id, r.data, r.at, (r.image != '') + (SELECT count(*) FROM shop_images i WHERE i.req_id = r.id) AS images FROM shop_requests r WHERE r.user_id = ? ORDER BY r.at").bind(user.id),
    env.DB.prepare("SELECT shop_id FROM shop_owners WHERE user_id = ?").bind(user.id),
  ]);
  return json({ pending: pending.results.map((r) => ({ ...r, data: JSON.parse(r.data) })), owned: owned.results.map((r) => r.shop_id) }, 200, allow);
}
// รูปของคำขอที่ยังรอตรวจ (เฉพาะของตัวเอง) ให้หน้าแก้ไขโชว์รูปเดิม แล้วเพิ่ม/ลบทีละรูปได้
async function myShopImages(request, env, allow, id) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  const row = await env.DB.prepare("SELECT image, image_mime FROM shop_requests WHERE id = ? AND user_id = ?").bind(id, user.id).first();
  if (!row) return json({ error: "not found" }, 404, allow);
  const { results } = await env.DB.prepare("SELECT image, mime FROM shop_images WHERE req_id = ? ORDER BY idx").bind(id).all();
  return json({ images: row.image ? [{ mime: row.image_mime, data: row.image }] : results.map((r) => ({ mime: r.mime, data: r.image })) }, 200, allow);
}

// ---- บอทอนุมัติเอง: คำขอที่รอเกิน AUTO_WAIT แล้วแอดมินยังไม่กด = บอทตรวจแล้วอนุมัติให้ (cron ทุก 1 นาที ใน wrangler.toml) ----
// เฉพาะช่อง (YouTube/TikTok) + ร้าน/โปรเจค (แฟนอาร์ตเป็นรูปล้วน บอทดูเนื้อหาไม่ได้ = ต้องให้คนดูเสมอ)
// ตรวจไม่ผ่าน = ไม่ลบ ไม่อนุมัติ เขียนเหตุผลไว้ใน data.bot แล้วรอแอดมินตัดสินเอง (หลังบ้านโชว์เหตุผล)
const AUTO_WAIT = 60e3;
const BOT = "🤖 บอท";
const githubApi = (env) => env.GITHUB_API ?? "https://api.github.com"; // เปลี่ยนได้เฉพาะตอนทดสอบในเครื่อง (bot.check.js)
// คำที่เจอบ่อยในโฆษณาพนัน/เว็บโป๊/สแปม เจอ = ให้แอดมินดูเอง (บอทเลือกไม่อนุมัติดีกว่าปล่อยหลุด)
const BAD_WORDS = /พนัน|บาคาร่า|สล็อต|คาสิโน|แทงบอล|หวย|เว็บตรง|ufabet|casino|baccarat|porn|xxx|nsfw|18\+|โป๊|เย็ด|หี|ควย|onlyfans|เงินกู้|airdrop|robux ?ฟรี|ฟรี ?robux|free ?robux|free ?nitro|nitro ?ฟรี/i;
// ลิงก์ที่บอทยอมให้ขึ้นเว็บเองได้ (โซเชียล/ร้านค้า/ที่ปล่อยงาน) เว็บอื่น = ให้แอดมินดูเอง (กันลิงก์หลอก/ฟิชชิ่ง)
const SAFE_HOSTS = ["youtube.com", "youtu.be", "tiktok.com", "discord.gg", "discord.com", "x.com", "twitter.com", "facebook.com", "fb.com", "fb.me",
  "instagram.com", "twitch.tv", "line.me", "lin.ee", "shopee.co.th", "lazada.co.th", "linktr.ee", "github.com", "modrinth.com", "curseforge.com",
  "planetminecraft.com", "mcpedl.com", "ko-fi.com", "patreon.com", "vgen.co", "booth.pm", "pixiv.net", "deviantart.com", "artstation.com"];
const safeLink = (u) => { try { const { protocol, hostname } = new URL(u); return protocol === "https:" && SAFE_HOSTS.some((h) => hostname === h || hostname.endsWith("." + h)); } catch { return false; } };
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

// ไฟล์ใน repo เว็บ: GET = { sha, text|b64 } หรือ null / PUT,DELETE ไม่สำเร็จ = throw (เช่น 409 มีคนแก้ไฟล์พร้อมกัน = รอบหน้าค่อยลองใหม่)
async function ghFile(env, method, path, body) {
  const r = await fetch(`${githubApi(env)}/repos/${REPO}/contents/${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { Authorization: "Bearer " + env.GITHUB_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "phuakphi-api",
      "Content-Type": "application/json", "Cache-Control": "no-cache" },
  });
  if (method === "GET") return r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error(`GitHub GET ${path} ${r.status}`));
  if (!r.ok) throw new Error(`GitHub ${method} ${path} ${r.status}`);
}
const ghJson = async (env, path) => { const f = await ghFile(env, "GET", path); return f && { sha: f.sha, data: JSON.parse(fromB64(f.content)) }; };
const putText = (env, path, text, sha, message) => ghFile(env, "PUT", path, { message, sha, content: toB64(new TextEncoder().encode(text)) });

// ตรวจข้อความ + ลิงก์ที่ทุกประเภทใช้ร่วมกัน คืนเหตุผลที่ไม่ผ่าน หรือ "" ถ้าผ่าน
function checkText(texts, links) {
  const bad = texts.find((t) => BAD_WORDS.test(String(t ?? "")));
  if (bad !== undefined) return `มีคำต้องห้ามในข้อความ "${String(bad).slice(0, 40)}"`;
  const link = links.find((l) => !safeLink(l.url));
  if (link) return `ลิงก์ ${String(link.url).slice(0, 60)} ไม่อยู่ในรายชื่อเว็บที่บอทเชื่อถือ`;
  return "";
}

// ใบสมัครช่อง: ช่องยังมีจริง + ID ตรง, ไม่ซ้ำกับช่องบนเว็บ, ข้อความ/ลิงก์ปลอดภัย, เพลย์ลิสต์ทุกอันเป็นของช่องนี้จริง
async function botChannel(env, row) {
  const d = JSON.parse(row.data);
  const hold = async (reason) => {
    await env.DB.prepare("UPDATE applications SET data = ? WHERE id = ?").bind(JSON.stringify({ ...d, bot: reason }), row.id).run();
    await logEvent(env, BOT, "channel", `ไม่อนุมัติอัตโนมัติ (รอแอดมิน): ช่อง ${d.name} (${d.handle}) เพราะ${reason}`);
  };
  const tiktok = d.platform === "tiktok";
  const yt = tiktok ? await tiktokProfile(d.handle, env) : await lookupChannel(d.handle, env);
  if (tiktok ? !yt : !yt || yt.id !== d.id) return hold(tiktok ? "หาช่องนี้ใน TikTok ไม่เจอ" : "หาช่องนี้ใน YouTube ไม่เจอ หรือ Channel ID ไม่ตรง");
  const file = await ghFile(env, "GET", "data.js");
  const parsed = file && parseDataJs(fromB64(file.content));
  if (!parsed) throw new Error("อ่าน data.js ไม่ได้");
  const same = (c) => (!tiktok && c.id === d.id) || String(c.handle).toLowerCase() === d.handle.toLowerCase();
  if (parsed.site.channels.some(same)) { // แอดมินเพิ่มไปแล้ว หรือสมัครซ้ำ = ลบใบสมัครทิ้งเฉย ๆ
    await env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(row.id).run();
    return logEvent(env, BOT, "channel", `ลบใบสมัครช่อง ${d.name} (${d.handle}) เพราะมีบนเว็บแล้ว`);
  }
  const why = checkText([d.name, d.tagline, ...d.links.map((l) => l.label), ...d.playlists.map((p) => p.title)], d.links);
  if (why) return hold(why);
  for (const p of d.playlists) {
    const o = await fetch(`${env.YOUTUBE ?? "https://www.youtube.com"}/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/playlist?list=" + p.id)}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const owner = String(o?.author_url ?? "").toLowerCase().endsWith("/" + d.handle.toLowerCase()) || (o && o.author_name === yt.name);
    if (!owner) return hold(`เพลย์ลิสต์ "${p.title}" เปิดไม่ได้หรือไม่ใช่ของช่องนี้`);
  }
  // รูปโปรไฟล์ใช้ของแพลตฟอร์มเสมอ (รูปที่คนสมัครอัปมาเอง บอทดูไม่ได้ว่าเหมาะสมไหม แอดมินเปลี่ยนทีหลังได้)
  let avatar = yt.avatar || d.ytAvatar || "";
  if (tiktok) { // ลิงก์รูป TikTok หมดอายุเอง = เอารูปขึ้น avatars/ ของเว็บ
    const a = await tiktokAvatar(yt.avatarUrl);
    if (!a) return hold("ดึงรูปโปรไฟล์จาก TikTok ไม่ได้");
    const path = `avatars/${d.handle.slice(1).replace(/[^\w-]/g, "")}-${row.id.slice(0, 8)}.${EXT[a.mime] ?? "webp"}`;
    if (!(await ghFile(env, "GET", path))) await ghFile(env, "PUT", path, { message: "บอท: รูปโปรไฟล์ช่อง " + d.handle, content: a.b64 });
    avatar = SITE + "/" + path;
  }
  parsed.site.channels.push({ name: d.name, tagline: d.tagline, ...(tiktok ? { platform: "tiktok" } : { id: yt.id }), handle: d.handle, avatar,
    contact: "", about: "", featured: [], playlists: d.playlists, links: d.links, schedule: [] });
  await putText(env, "data.js", dataJsText(parsed), file.sha, `บอท: เพิ่มช่อง ${d.handle} (อนุมัติอัตโนมัติ)`);
  await env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(row.id).run();
  await logEvent(env, BOT, "channel", `อนุมัติอัตโนมัติ: เพิ่มช่อง ${d.name} (${d.handle}) ของ ${row.user_name}`);
}

// โฆษณาร้าน/โปรเจค: ข้อความ/ลิงก์ปลอดภัย แล้วทำเหมือนแอดมินกดอนุมัติ (รูปขึ้น shops/ + เพิ่ม/แทนใน shops.json)
async function botShop(env, row) {
  const d = JSON.parse(row.data), w = d.kind === "project" ? "โปรเจค" : "ร้าน", shopId = row.shop_id ?? row.id;
  const hold = async (reason) => {
    await env.DB.prepare("UPDATE shop_requests SET data = ? WHERE id = ?").bind(JSON.stringify({ ...d, bot: reason }), row.id).run();
    await logEvent(env, BOT, "shop", `ไม่อนุมัติอัตโนมัติ (รอแอดมิน): ${w} ${d.name} เพราะ${reason}`);
  };
  const why = checkText([d.name, d.desc, ...d.links.map((l) => l.label)], d.links);
  if (why) return hold(why);
  const { results } = await env.DB.prepare("SELECT image, mime FROM shop_images WHERE req_id = ? ORDER BY idx").bind(row.id).all();
  const pics = row.image ? [{ image: row.image, mime: row.image_mime }] : results;
  const shops = await ghJson(env, "shops.json") ?? { sha: undefined, data: [] };
  const old = shops.data.find((x) => x.id === shopId) ?? null;
  const oldSrcs = old ? (Array.isArray(old.images) ? old.images : [old.src]) : [];
  if (!pics.length && !old) return hold("ไม่มีรูป และร้านเดิมถูกเอาออกจากเว็บแล้ว");
  const srcs = [];
  for (const [i, p] of pics.entries()) {
    const src = `shops/${row.id.slice(0, 8)}-${i}.${EXT[p.mime] ?? "webp"}`;
    if (!(await ghFile(env, "GET", src))) await ghFile(env, "PUT", src, { message: "รูปร้าน " + d.name, content: p.image });
    srcs.push(src);
  }
  const images = srcs.length ? srcs : oldSrcs, now = new Date().toISOString();
  const entry = { id: shopId, src: images[0], images, ...d, added: old?.added ?? now, ...(old && { edited: now }), ...(old?.verified && { verified: true }), ...(old?.partner && { partner: true }) };
  const list = old ? shops.data.map((x) => (x.id === shopId ? entry : x)) : [entry, ...shops.data];
  await putText(env, "shops.json", JSON.stringify(list, null, 2) + "\n", shops.sha, `บอท: ${old ? "แก้" : "เพิ่ม"}${w} ${d.name} (อนุมัติอัตโนมัติ)`);
  for (const src of oldSrcs.filter((x) => srcs.length && !srcs.includes(x))) { // รูปเดิมที่ถูกแทน
    const f = await ghFile(env, "GET", src);
    if (f) await ghFile(env, "DELETE", src, { message: "บอท: ลบรูปร้าน", sha: f.sha });
  }
  await env.DB.batch([env.DB.prepare("DELETE FROM shop_requests WHERE id = ?").bind(row.id), env.DB.prepare("DELETE FROM shop_images WHERE req_id = ?").bind(row.id)]);
  await logEvent(env, BOT, "shop", `อนุมัติอัตโนมัติ: ${old ? "แก้" : "ลง"}${w} ${d.name} ของ ${row.user_name}`);
}

// ทีละ 1 คำขอต่อรอบ (เก่าสุดก่อน) = เรียกเว็บอื่นไม่เกิน ~35 ครั้งต่อรอบ อยู่ในโควตา Cloudflare
async function autoApprove(env) {
  if (!env.GITHUB_TOKEN) return;
  const before = Date.now() - AUTO_WAIT;
  const fresh = (r) => !JSON.parse(r.data).bot; // บอทเคยตรวจไม่ผ่านแล้ว = รอแอดมิน ไม่ตรวจซ้ำ (เจ้าของร้านแก้คำขอ = data ใหม่ = ตรวจใหม่)
  const apps = (await env.DB.prepare("SELECT id, data, user_name, at FROM applications WHERE at < ? ORDER BY at").bind(before).all()).results.filter(fresh);
  const shops = (await env.DB.prepare("SELECT id, shop_id, data, image, image_mime, user_name, at FROM shop_requests WHERE at < ? ORDER BY at").bind(before).all()).results.filter(fresh);
  const next = [...apps.map((r) => [r, botChannel]), ...shops.map((r) => [r, botShop])].sort((a, b) => a[0].at - b[0].at)[0];
  if (next) await next[1](env, next[0]);
}

// ---- ใบสมัคร KENTO ACADEMY: บอท (KENTO_BOT_TOKEN) โพสต์ลงห้องทีมงาน ปุ่ม kt:app:call|no:<uid> (สัมภาษณ์แล้วค่อย ok) บอท KENTO บน VPS รับต่อ ----
const KENTO_GUILD = "1579047134592761916";
const KENTO_ROOM = "📥・ใบสมัคร";
const KENTO_GROUPS = ["AKATSUKI", "KOKURYU"];
const KENTO_LIMIT = { AKATSUKI: 50, KOKURYU: 50 }; // กลุ่มที่จำกัดคน (ไม่อยู่ในนี้ = ไม่จำกัด)

// ที่ใช้ไป = คนที่มียศกลุ่มนั้น (รวม Leader) + ใบสมัครที่เลือกกลุ่มนั้นแล้วยังรอตรวจ (ข้อความในห้องใบสมัครที่ยังมีปุ่ม)
// ใบที่กด ❌ ปุ่มหาย = ที่คืน / กด ✅ บอทให้ยศกลุ่ม = นับจากยศแทน
export function kentoCount(members, roles, msgs) {
  const out = {};
  for (const [g, max] of Object.entries(KENTO_LIMIT)) {
    const ids = new Set(roles.filter((r) => r.name.includes(g)).map((r) => r.id));
    const inRole = members.filter((m) => m.roles.some((r) => ids.has(r))).length;
    const pending = msgs.filter((m) => m.components?.length && m.embeds?.[0]?.fields?.some((x) => x.name.includes("กลุ่ม") && x.value === g)).length;
    out[g] = { max, left: Math.max(0, max - inRole - pending) };
  }
  return out;
}
const kentoBot = (env) => (method, path, body) => fetch(`${discordApi(env)}/v10${path}`, { method,
  headers: { Authorization: "Bot " + env.KENTO_BOT_TOKEN, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
// shortcut: ดูแค่ 100 ใบล่าสุดในห้อง และถ้าส่งพร้อมกันตอนเหลือ 1 ที่อาจเกินได้ 1-2 คน ถ้าเจอจริงค่อยย้ายไปนับใน D1
async function kentoMembers(bot) {
  let members = [], after = "0";
  for (let n = 0; n < 10; n++) { // สูงสุด 10,000 คน
    const page = await bot("GET", `/guilds/${KENTO_GUILD}/members?limit=1000&after=${after}`).then((r) => (r.ok ? r.json() : []));
    members = members.concat(page);
    if (page.length < 1000) break;
    after = page.at(-1).user.id;
  }
  return members;
}
async function kentoSlots(bot, roles, room) {
  const members = await kentoMembers(bot);
  const msgs = room ? await bot("GET", `/channels/${room.id}/messages?limit=100`).then((r) => (r.ok ? r.json() : [])) : [];
  return kentoCount(members, roles, msgs);
}
let slotCache = { at: 0, data: null }; // กันคนเปิดหน้าเว็บรัว ๆ แล้วยิง Discord ทุกครั้ง (เก็บ 20 วิ ต่อเครื่อง Cloudflare)
async function kentoSlotsCached(env) {
  if (slotCache.data && Date.now() - slotCache.at < 20e3) return slotCache.data;
  const bot = kentoBot(env);
  const [roles, chans] = await Promise.all([bot("GET", `/guilds/${KENTO_GUILD}/roles`).then((r) => r.json()), bot("GET", `/guilds/${KENTO_GUILD}/channels`).then((r) => r.json())]);
  slotCache = { at: Date.now(), data: await kentoSlots(bot, roles, chans.find?.((c) => c.name === KENTO_ROOM && c.type === 0)) };
  return slotCache.data;
}
// ช่องในฟอร์ม: [key, หัวข้อในดิส, ยาวสุด, สั้นสุด]
const KENTO_FIELDS = [["mc", "🎮 ชื่อในเกม", 16, 3], ["age", "🎂 อายุจริง", 10, 1], ["charName", "🪪 ชื่อตัวละคร", 60, 1], ["charAge", "🎂 อายุตัวละคร", 20, 1],
  ["from", "🏠 มาจากที่ไหน", 100, 1], ["group", "⚔️ กลุ่ม", 20, 1], ["personality", "💭 นิสัย", 500, 1], ["exp", "🎭 เคยเล่นโรลเพลย์", 300, 1], ["story", "📖 เนื้อเรื่องตัวละคร", 2000, 1]];

export function kentoCheck(body) {
  const f = {};
  for (const [k, label, max, min] of KENTO_FIELDS) {
    f[k] = String(body?.[k] ?? "").trim();
    if (f[k].length < min) return { error: min > 1 ? `${label} ต้องยาวอย่างน้อย ${min} ตัวอักษร` : `กรอก${label.slice(label.indexOf(" ") + 1)}ด้วยนะ` };
    if (f[k].length > max) return { error: `${label} ยาวเกิน ${max} ตัวอักษร` };
  }
  // เนื้อเรื่อง: พิมพ์ 50 ตัวขึ้นไป หรือวางลิงก์เดียว (Google Docs / Canva ฯลฯ) ทีมงานกดเปิดจากการ์ดในดิสได้
  if (f.story.length < 50 && !/^https?:\/\/\S+$/.test(f.story)) return { error: "📖 เนื้อเรื่องตัวละคร ต้องยาวอย่างน้อย 50 ตัวอักษร หรือวางเป็นลิงก์ (ขึ้นต้น https://)" };
  if (!/^\w{3,16}$/.test(f.mc)) return { error: "ชื่อในเกมใช้ได้แค่ a-z, 0-9, _ (3-16 ตัว)" };
  if (!/^\d+$/.test(f.age) || +f.age < 7 || +f.age > 99) return { error: "อายุจริงใส่เป็นตัวเลข" };
  if (!/^\d{1,4}$/.test(f.charAge) || +f.charAge < 18) return { error: "ตัวละครต้องอายุ 18 ปีขึ้นไป (ใส่เป็นตัวเลข)" }; // โรล 18+
  if (!KENTO_GROUPS.includes(f.group)) return { error: "เลือกกลุ่มก่อนนะ" };
  if (body?.agree !== true) return { error: "ต้องกดยอมรับกฎก่อนนะ" };
  return { f };
}

// ผลใบสมัครอ่านจากการ์ดในดิส (บอท KENTO เขียนช่อง 📞 / ✅ / ❌ / ✏️ แก้: <หัวข้อช่อง> ลงการ์ดตอนทีมงานกดปุ่ม)
const afterFirstLine = (v) => (v ?? "").split("\n").slice(1).join("\n").replace(/\n?\(ส่ง DM ไม่ได้[^)]*\)/, "").trim();
export function kentoStatus(msg) {
  if (!msg) return { status: "gone" }; // ทีมงานลบการ์ดทิ้ง = ส่งใหม่ได้
  const fields = msg.embeds?.[0]?.fields ?? [];
  const has = (p) => fields.find((x) => x.name.startsWith(p));
  const no = has("❌"), ok = has("✅"), call = has("📞");
  const feedback = {};
  for (const x of fields) {
    if (!x.name.startsWith("✏️ แก้: ")) continue;
    const k = KENTO_FIELDS.find(([, label]) => label === x.name.replace("✏️ แก้: ", ""))?.[0];
    if (k) feedback[k] = x.value;
  }
  return { status: no ? "no" : ok ? "ok" : call ? "call" : "pending", feedback, note: no ? afterFirstLine(no.value) : "", call: call ? afterFirstLine(call.value) : "" };
}
async function kentoMine(env, user, bot) {
  const row = await env.DB.prepare("SELECT data, channel_id, msg_id FROM kento_apply WHERE user_id = ?").bind(user.id).first();
  if (!row) return { status: "none" };
  const r = row.msg_id ? await bot("GET", `/channels/${row.channel_id}/messages/${row.msg_id}`) : null;
  if (r && !r.ok && r.status !== 404) throw new Error("discord " + r.status);
  const card = r?.ok ? await r.json() : null;
  return { ...kentoStatus(card), data: JSON.parse(row.data), card }; // card = ใช้ตอนแก้ใบ (หน้าเว็บไม่ได้รับ)
}

export const kentoMessage = (user, f) => ({
  content: "📥 มีใบสมัครใหม่ รอทีมงานตรวจ", allowed_mentions: { parse: [] },
  embeds: [{ color: 0xff8fc7, title: `📥 ใบสมัคร: ${f.charName}`, thumbnail: { url: user.avatar },
    description: `👤 <@${user.id}> (${user.name})\n\n**📖 เนื้อเรื่องตัวละคร**\n${f.story}`,
    fields: KENTO_FIELDS.filter(([k]) => k !== "story").map(([k, name]) => ({ name, value: f[k] || "-", inline: !["personality", "exp"].includes(k) })),
    footer: { text: "สมัครผ่าน kento.phuakphi.site" }, timestamp: new Date().toISOString() }],
  components: [{ type: 1, components: [
    { type: 2, style: 1, label: "เรียกสัมภาษณ์", emoji: { name: "📞" }, custom_id: `kt:app:call:${user.id}` },
    { type: 2, style: 4, label: "ไม่ผ่าน", emoji: { name: "❌" }, custom_id: `kt:app:no:${user.id}` }] }],
});

// ทีมงาน KENTO = เจ้าของดิส / ยศที่มีสิทธิ์แอดมิน / ยศชื่อ หัวหน้าโปรเจค หรือ ทีมงาน (เทียบแค่ตัวหนังสือ เปลี่ยนลายยศได้ เหมือนบอท)
const coreName = (s) => String(s).replace(/[^\p{L}\p{M}\p{N}]|[\uFE0F\u200D]/gu, "").toLowerCase();
export function kentoIsStaff(uid, ownerId, memberRoles, roles) {
  if (uid === ownerId) return true;
  return roles.some((r) => memberRoles.includes(r.id) && ((BigInt(r.permissions ?? 0) & 8n) !== 0n || ["หัวหน้าโปรเจค", "ทีมงาน"].includes(coreName(r.name))));
}
// แถวใน D1 + การ์ดในห้องใบสมัคร (id → ข้อความ) = รายการหลังบ้าน ล่าสุดก่อน
export function kentoAdminList(rows, cards, guild = KENTO_GUILD) {
  return rows.map((row) => {
    const msg = cards.get(row.msg_id), who = msg?.embeds?.[0]?.description?.split("\n")[0] ?? "";
    return { uid: row.user_id, at: row.at, data: JSON.parse(row.data), name: who.match(/\((.*)\)$/)?.[1] ?? "", avatar: msg?.embeds?.[0]?.thumbnail?.url ?? "",
      edited: !!msg?.embeds?.[0]?.footer?.text?.includes(KENTO_EDITED), // บอทกดปุ่มแล้วยังเก็บ footer เดิมไว้
      ...kentoStatus(msg ?? null), link: msg ? `https://discord.com/channels/${guild}/${row.channel_id}/${row.msg_id}` : "" };
  });
}
// ล็อกอิน + มียศทีมงานในดิส KENTO: ได้ { bot, chans } / ไม่ผ่าน = { res } ส่งกลับได้เลย
async function kentoStaff(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return { res: json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow) };
  if (!env.KENTO_BOT_TOKEN) return { res: json({ error: "ยังไม่พร้อม" }, 503, allow) };
  const bot = kentoBot(env);
  const [mem, roles, guild, chans] = await Promise.all([bot("GET", `/guilds/${KENTO_GUILD}/members/${user.id}`), bot("GET", `/guilds/${KENTO_GUILD}/roles`).then((r) => r.json()),
    bot("GET", `/guilds/${KENTO_GUILD}`).then((r) => r.json()), bot("GET", `/guilds/${KENTO_GUILD}/channels`).then((r) => r.json())]);
  if (!mem.ok || !kentoIsStaff(user.id, guild.owner_id, (await mem.json()).roles, roles)) return { res: json({ error: "หน้านี้สำหรับทีมงาน KENTO เท่านั้น", staff: false }, 403, allow) };
  return { bot, chans, roles };
}
// ลบใบสมัครที่เลือก: ลบแถวใน D1 + การ์ดในห้องใบสมัคร (ที่กลุ่มคืน) แล้วคนนั้นสมัครใหม่ได้
async function kentoDelete(request, env, allow) {
  const { res, bot } = await kentoStaff(request, env, allow);
  if (res) return res;
  const uids = (await request.json().catch(() => null))?.uids;
  if (!Array.isArray(uids) || !uids.length || uids.length > 100 || !uids.every((u) => /^\d{17,20}$/.test(u))) return json({ error: "เลือกใบสมัครไม่ถูกต้อง" }, 400, allow);
  const { results } = await env.DB.prepare(`SELECT user_id, channel_id, msg_id FROM kento_apply WHERE user_id IN (${uids.map(() => "?").join(",")})`).bind(...uids).all();
  for (const row of results) {
    const r = await bot("DELETE", `/channels/${row.channel_id}/messages/${row.msg_id}`);
    if (!r.ok && r.status !== 404) { console.error("kento delete card", r.status, await r.text()); return json({ error: "ลบการ์ดในดิสไม่สำเร็จ ลองใหม่อีกทีนะ" }, 502, allow); }
    await env.DB.prepare("DELETE FROM kento_apply WHERE user_id = ?").bind(row.user_id).run();
  }
  slotCache.at = 0;
  return json({ ok: true, deleted: results.length }, 200, allow);
}
async function kentoAdmin(request, env, allow) {
  const { res, bot, chans, roles } = await kentoStaff(request, env, allow);
  if (res) return res;
  const room = chans.find?.((c) => c.name === KENTO_ROOM && c.type === 0);
  const cardsP = (async () => {
    const cards = new Map(); // ใหม่ก่อน (หน้าแรก = 100 ใบล่าสุด ใช้นับที่ว่างต่อ)
    // shortcut: อ่านการ์ดย้อนหลังแค่ 1,000 ข้อความในห้อง เก่ากว่านั้นขึ้นว่า "ลบการ์ดแล้ว" ถ้าใบเยอะจริงค่อยเก็บสถานะลง D1
    for (let before = "", n = 0; room && n < 10; n++) {
      const page = await bot("GET", `/channels/${room.id}/messages?limit=100${before && "&before=" + before}`).then((r) => (r.ok ? r.json() : []));
      for (const m of page) cards.set(m.id, m);
      if (page.length < 100) break;
      before = page.at(-1).id;
    }
    return cards;
  })();
  const fresh = slotCache.data && Date.now() - slotCache.at < 20e3;
  const [cards, { results }, members] = await Promise.all([cardsP,
    env.DB.prepare("SELECT user_id, at, data, channel_id, msg_id FROM kento_apply ORDER BY at DESC LIMIT 1000").all(), fresh ? null : kentoMembers(bot)]);
  if (!fresh) slotCache = { at: Date.now(), data: kentoCount(members, roles, [...cards.values()].slice(0, 100)) };
  return json({ apps: kentoAdminList(results, cards), slots: slotCache.data }, 200, allow);
}

// ---- ร้านเว็บ FROST SMP (frost.phuakphi.site): ที่นี่เก็บสินค้า/ออเดอร์ + รับสลิปเข้าคิว
// บอท Frost ดึงคิวไปตรวจสลิปกับ EasySlip (key อยู่ที่บอทที่เดียว) + กันสลิปซ้ำกับสมุดของดิส + ส่งของผ่าน RCON ตามคำสั่งของสินค้า
// หลังบ้าน = ทีมงานในดิสหลักของบอท (บอทส่งรายชื่อมาที่ /frost/staff ทุก 5 นาที) หรือแอดมินเว็บ (ADMIN_IDS)
const FROST_IGN = /^(?=.{3,16}$).?[A-Za-z0-9_]+$/; // เหมือน IGN_RE ของบอท (Bedrock = . นำหน้า)
export const frostIgn = (s) => { let n = String(s ?? "").trim().replace(/\s+/g, "_"); if (n.startsWith(".")) n = n.slice(0, 16); return FROST_IGN.test(n) ? n : null; };
export const FROST_CATS = ["rank", "box", "key", "item", "other"];
const FROST_TOPUP_MIN = 10; // บาท (ทุกสลิปกินโควต้า EasySlip) ตัวเลขเดียวกันอยู่ในหน้าเว็บ index.html
const FROST_COLORS = ["ice", "pink", "gold", "green", "purple", "red"];
const PUBLIC_COLS = "id, cat, name, price, tag, perks, color, (image IS NOT NULL) AS has_image, sort, hidden, updated_at";

// QR พร้อมเพย์ (EMVCo) ตามราคา — เบอร์อยู่ใน secret PROMPTPAY_ID ไม่อยู่ในโค้ดเว็บ (ตรรกะเดียวกับ lib/promptpay.js ของบอท)
const tlv = (id, v) => id + String(v.length).padStart(2, "0") + v;
export function promptpayPayload(promptpayId, amount) {
  let id = String(promptpayId).replace(/\D/g, "");
  if (id.length === 11 && id.startsWith("66")) id = "0" + id.slice(2);
  const account = id.length === 10 ? tlv("01", ("0066" + id.slice(1)).padStart(13, "0")) : id.length === 13 ? tlv("02", id) : id.length === 15 ? tlv("03", id) : null;
  if (!account) return null;
  const body = tlv("00", "01") + tlv("01", "12") + tlv("29", tlv("00", "A000000677010111") + account) + tlv("58", "TH") + tlv("53", "764") + tlv("54", Number(amount).toFixed(2)) + "6304";
  let crc = 0xffff;
  for (let i = 0; i < body.length; i++) { crc ^= body.charCodeAt(i) << 8; for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return body + crc.toString(16).toUpperCase().padStart(4, "0");
}
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// คำสั่งในเกม (บรรทัดละคำสั่ง ตัด / หน้าออก) -> { commands } หรือ { error }
// "random: คำสั่ง A | คำสั่ง B" = สุ่ม 1 คำสั่งต่อการซื้อ 1 ครั้ง · ใส่ชื่อทุกตัว "random: ชื่อ A => คำสั่ง A | ชื่อ B => คำสั่ง B" = หน้าเว็บมีวงล้อสุ่ม
const frostOpts = (line) => (/^random:/i.test(line) ? line.slice(7).split("|").map((x) => { const [, label, cmd] = x.trim().match(/^(?:([^{}"=>]{1,30}?)\s*=>\s*)?(.*)$/); return { label, cmd: cmd.trim().replace(/^\//, "") }; }).filter((o) => o.cmd) : null);
// ชื่อของที่สุ่มได้ (โชว์บนวงล้อ) หรือ null = ไม่ใช่ของสุ่มแบบมีชื่อ
export const frostSpins = (commands) => { const o = String(commands ?? "").split("\n").map(frostOpts).find((x) => x?.length > 1 && x.every((y) => y.label)); return o ? o.map((x) => x.label) : null; };
// สุ่มตั้งแต่ตอนสร้างออเดอร์: บอทได้คำสั่งเดียวที่สุ่มแล้ว · won = ชื่อที่ได้ (บอกลูกค้าหลังของส่งแล้วเท่านั้น ดู frostMy)
export function frostRoll(commands) {
  let won = null;
  const out = String(commands ?? "").split("\n").map((l) => {
    const o = frostOpts(l); if (!o?.length) return l;
    const pick = o[crypto.getRandomValues(new Uint32Array(1))[0] % o.length];
    won ??= pick.label ?? null; return pick.cmd;
  }).join("\n");
  return { commands: out, won };
}
export function frostCommandsCheck(text, needIgn = true) {
  const cmds = String(text ?? "").replace(/\r/g, "").split("\n").map((l) => l.trim().replace(/^\//, "")).filter(Boolean);
  if (!cmds.length || cmds.length > 10 || cmds.some((c) => c.length > 400)) return { error: "คำสั่งในเกม 1-10 บรรทัด บรรทัดละไม่เกิน 400 ตัว" };
  for (const c of cmds) if (/^random:/i.test(c) && c.slice(7).split("|").map((x) => x.trim().replace(/^\//, "")).filter(Boolean).length < 2) return { error: "บรรทัด random: ต้องมีอย่างน้อย 2 คำสั่ง คั่นด้วย |" };
  if (cmds.some((c) => { const o = frostOpts(c); return o && o.some((x) => x.label) && !o.every((x) => x.label); })) return { error: "บรรทัด random: ถ้าใส่ชื่อ (ชื่อ => คำสั่ง) ต้องใส่ให้ครบทุกตัว" };
  if (needIgn && !cmds.some((c) => c.includes("{ign}"))) return { error: "คำสั่งในเกมต้องมี {ign} (ชื่อผู้ซื้อ) อย่างน้อย 1 บรรทัด" };
  return { commands: cmds.join("\n") };
}
// ข้อมูลสินค้าจากหลังบ้าน -> { p } หรือ { error } (คำสั่งในเกม: บรรทัดละคำสั่ง ต้องมี {ign} อย่างน้อย 1 บรรทัด)
export function frostProductCheck(b) {
  const p = {
    id: String(b?.id ?? "").trim().toLowerCase(), cat: String(b?.cat ?? ""), name: String(b?.name ?? "").trim(), price: Number(b?.price),
    tag: String(b?.tag ?? "").trim(), perks: String(b?.perks ?? "").replace(/\r/g, "").trim(), color: String(b?.color ?? "ice"),
    sort: Math.trunc(Number(b?.sort) || 0), hidden: b?.hidden ? 1 : 0,
  };
  if (!/^[a-z0-9-]{2,32}$/.test(p.id)) return { error: "รหัสสินค้าใช้ a-z 0-9 - ยาว 2-32 ตัว" };
  if (!FROST_CATS.includes(p.cat)) return { error: "เลือกหมวดสินค้า" };
  if (!p.name || p.name.length > 40) return { error: "ชื่อสินค้ายาว 1-40 ตัว" };
  if (!(p.price >= 1 && p.price <= 100000) || Math.round(p.price * 100) !== p.price * 100) return { error: "ราคา 1-100,000 บาท (ทศนิยมไม่เกิน 2 ตำแหน่ง)" };
  if (p.tag.length > 60 || p.perks.length > 1500) return { error: "คำอธิบายยาวเกินไป" };
  if (!FROST_COLORS.includes(p.color)) p.color = "ice";
  const c = frostCommandsCheck(b?.commands);
  if (c.error) return { error: c.error };
  p.commands = c.commands;
  return { p };
}

async function frostIsStaff(request, env) {
  const user = await sessionUser(request, env);
  if (!user) return { user: null };
  if (user.admin) return { user, staff: true };
  return { user, staff: !!(await env.DB.prepare("SELECT 1 FROM frost_staff WHERE user_id = ? AND at > ?").bind(user.id, Date.now() - 3600e3).first()) };
}

// ---- อัปเกรดยศ: ตัวละครที่ล็อกอิน (mc:<uuid>) มียศอยู่แล้ว = จ่ายแค่ส่วนต่าง ----
// ยศที่แพงสุดที่ตัวละครนี้มี (นับเฉพาะยศที่เป็นสินค้าในร้าน) -> { name, id, label, price } หรือ null
async function frostOwned(env, user) {
  if (!user.id.startsWith("mc:")) return null;
  const row = await env.DB.prepare("SELECT name, ranks FROM frost_ranks WHERE uuid = ?").bind(user.id.slice(3)).first();
  if (!row) return null;
  const have = new Set(row.ranks.split(","));
  const { results } = await env.DB.prepare("SELECT id, name, price FROM frost_products WHERE cat = 'rank' ORDER BY price DESC").all();
  const best = results.find((r) => have.has(r.id));
  return best ? { name: row.name, id: best.id, label: best.name, price: best.price } : null;
}
// ราคาที่คนนี้ต้องจ่ายจริง: asked = ราคาที่หน้าเว็บโชว์ (ไม่ส่งมา = หน้าเก่า คิดราคาเต็ม) ไม่ตรงกัน = ไม่รับ กันจ่ายผิดยอด
async function frostPriceFor(env, user, p, ign, asked) {
  if (asked == null) return p;
  const own = p.cat === "rank" ? await frostOwned(env, user) : null;
  let out = p;
  if (own && own.name.toLowerCase() === ign.toLowerCase()) {
    if (own.price >= p.price) return { error: `${own.name} มียศ ${own.label} อยู่แล้ว (ซื้อให้เพื่อนใส่ชื่อเพื่อนได้)` };
    out = { ...p, price: Math.max(1, Math.round((p.price - own.price) * 100) / 100), name: `${p.name} (อัปเกรดจาก ${own.label})` };
  }
  return Number(asked) === out.price ? out : { error: "ราคาเปลี่ยนจากที่หน้าเว็บโชว์ รีเฟรชหน้าแล้วลองใหม่นะ ถ้าโอนไปแล้วเปิดตั๋วในดิสพร้อมสลิปได้เลย" };
}
// ปลั๊กอิน FrostLink ส่งยศมา (แทนที่ของเดิมทั้งหมด = ถอดยศแล้วส่วนลดหายด้วย)
async function frostRankSync(request, env) {
  const b = await request.json().catch(() => null), name = frostIgn(b?.name), uuid = String(b?.uuid ?? "").toLowerCase();
  if (!name || !/^[0-9a-f-]{32,36}$/.test(uuid) || !Array.isArray(b?.ranks) || b.ranks.length > 50 || !b.ranks.every((r) => /^[a-z0-9_-]{1,40}$/.test(r))) return json({ error: "bad" }, 400, "*");
  await env.DB.prepare("INSERT INTO frost_ranks (uuid, name, ranks, at) VALUES (?, ?, ?, ?) ON CONFLICT(uuid) DO UPDATE SET name = excluded.name, ranks = excluded.ranks, at = excluded.at")
    .bind(uuid, name, b.ranks.join(","), Date.now()).run();
  return json({ ok: true }, 200, "*");
}

async function frostSlip(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  if (Number(request.headers.get("Content-Length") ?? 0) > 3 * 1024 * 1024) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const form = await request.formData().catch(() => null);
  const topup = form?.get("rank") === "topup", amount = Number(form?.get("amount")), image = form?.get("image");
  if (topup && !(Number.isInteger(amount) && amount >= FROST_TOPUP_MIN && amount <= 100000)) return json({ error: `เติมพ้อยขั้นต่ำ ${FROST_TOPUP_MIN} บาท (จำนวนเต็ม)` }, 400, allow);
  // เติมพ้อยไม่มีของในเกม แต่บอทต้องมีชื่อ+คำสั่ง: ใช้ "list" (แค่ถามรายชื่อคนออนไลน์ ไม่เปลี่ยนอะไรในเซิร์ฟ)
  const ign = topup ? (user.id.startsWith("mc:") && frostIgn(user.name)) || "WebPoints" : frostIgn(form?.get("ign"));
  let p = topup ? { id: "topup", name: "เติมพ้อย", price: amount, commands: "list" }
    : await env.DB.prepare("SELECT id, cat, name, price, commands FROM frost_products WHERE id = ? AND hidden = 0").bind(String(form?.get("rank") ?? "")).first();
  if (!p) return json({ error: "ไม่พบสินค้านี้ (อาจถูกปิดขายแล้ว) รีเฟรชหน้าแล้วเลือกใหม่นะ" }, 400, allow);
  if (!ign) return json({ error: "ชื่อในเกมไม่ถูกต้อง (อังกฤษ ตัวเลข _ ยาว 3-16 ตัว มือถือ/Bedrock ใส่ . นำหน้า เช่น .Steve)" }, 400, allow);
  if (!(image instanceof File) || !/^image\/(jpeg|png|webp)$/.test(image.type) || image.size > 2 * 1024 * 1024) return json({ error: "แนบรูปสลิป (JPG/PNG) ไม่เกิน 2MB" }, 400, allow);
  p = await frostPriceFor(env, user, p, ign, form.get("price"));
  if (p.error) return json({ error: p.error }, 409, allow);
  // กันยิงรัว / เปลืองโควต้า EasySlip: ส่งได้ 8 ครั้งต่อชั่วโมงต่อคน
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM frost_orders WHERE user_id = ? AND at > ? AND mode IN ('slip', 'topup')").bind(user.id, Date.now() - 3600e3).first();
  if (n >= 8) return json({ error: "ส่งสลิปบ่อยเกินไป รอสักครู่ หรือติดต่อทีมงานในดิส" }, 429, allow);
  const roll = frostRoll(p.commands);
  const out = await env.DB.prepare(`INSERT INTO frost_orders (rank, ign, user_id, user_name, at, status, slip, slip_mime, product_name, price, commands, won, mode)
    VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`)
    .bind(p.id, ign, user.id, user.name, Date.now(), b64(new Uint8Array(await image.arrayBuffer())), image.type, p.name, p.price, roll.commands, roll.won, topup ? "topup" : "slip").run();
  return json({ ok: true, id: out.meta.last_row_id }, 200, allow);
}
// ใช้พ้อยซื้อของ: เช็กยอด+ตัดพ้อยใน INSERT คำสั่งเดียว = กดรัว/เปิดหลายแท็บก็ใช้เกินยอดไม่ได้ (ส่งของไม่สำเร็จ = frostDone คืนพ้อย)
async function frostPointsBuy(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินก่อนนะ", login: true }, 401, allow);
  const b = await request.json().catch(() => null), ign = frostIgn(b?.ign);
  let p = await env.DB.prepare("SELECT id, cat, name, price, commands FROM frost_products WHERE id = ? AND hidden = 0").bind(String(b?.product ?? "")).first();
  if (!p) return json({ error: "ไม่พบสินค้านี้ (อาจถูกปิดขายแล้ว) รีเฟรชหน้าแล้วเลือกใหม่นะ" }, 400, allow);
  if (!ign) return json({ error: "ชื่อในเกมไม่ถูกต้อง (อังกฤษ ตัวเลข _ ยาว 3-16 ตัว มือถือ/Bedrock ใส่ . นำหน้า เช่น .Steve)" }, 400, allow);
  p = await frostPriceFor(env, user, p, ign, b.price);
  if (p.error) return json({ error: p.error }, 409, allow);
  const cost = Math.ceil(p.price), roll = frostRoll(p.commands);
  const out = await env.DB.prepare(`INSERT INTO frost_orders (rank, ign, user_id, user_name, at, status, product_name, price, commands, won, mode, note, by_name, points)
    SELECT ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, 'points', ?, 'ใช้พ้อยซื้อในเว็บ', ? WHERE (SELECT COALESCE(SUM(points), 0) FROM frost_orders WHERE user_id = ?) >= ?`)
    .bind(p.id, ign, user.id, user.name, Date.now(), p.name, p.price, roll.commands, roll.won, `จ่าย ${cost} พ้อย`, -cost, user.id, cost).run();
  if (!out.meta.changes) return json({ error: "พ้อยไม่พอ เติมพ้อยก่อนนะ" }, 409, allow);
  return json({ ok: true, id: out.meta.last_row_id }, 200, allow);
}
async function frostMy(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  const { results } = await env.DB.prepare("SELECT id, rank, product_name, ign, amount, price, status, reason, granted_as, at, mode, points, CASE WHEN status IN ('granted', 'queued') THEN won END AS won FROM frost_orders WHERE user_id = ? AND mode IN ('slip', 'topup', 'points') ORDER BY id DESC LIMIT 10").bind(user.id).all();
  const { points } = await env.DB.prepare("SELECT COALESCE(SUM(points), 0) AS points FROM frost_orders WHERE user_id = ?").bind(user.id).first();
  return json({ orders: results, points, own: await frostOwned(env, user) }, 200, allow);
}

// บอท Frost ใช้: รหัสลับเดียวกันใน .env ของบอท (FROST_WEB_SECRET) และ secret ของ worker (FROST_BOT_SECRET)
const frostBot = (request, env) => { const t = bearer(request); return !!env.FROST_BOT_SECRET && t.length === env.FROST_BOT_SECRET.length && timingSafeEq(t, env.FROST_BOT_SECRET); };
function timingSafeEq(a, b) { let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
// ประกาศในแชทเกมว่ามีคนซื้อ: ต่อท้ายคำสั่งตอนบอทมารับ ไม่เก็บลงออเดอร์ = ส่งซ้ำไม่ประกาศซ้ำ · บอทรันต่อเมื่อของส่งสำเร็จ · ไม่บอกผลสุ่ม (วงล้อในเว็บยังหมุนอยู่) · ยศไม่ต้อง ปลั๊กอิน FrostGrant ประกาศเองแล้ว
export function frostAnnounce(o) {
  const friend = o.user_id.startsWith("mc:") && o.user_name && o.user_name.toLowerCase() !== o.ign.toLowerCase(); // ล็อกอินด้วย Discord ไม่รู้ชื่อในเกมคนจ่าย
  const t = (text, color) => ({ text, color });
  return "tellraw @a " + JSON.stringify(["", t("❄ FROST ", "#7fd4ff"), t("SHOP ", "#c8f0ff"), t("» ", "dark_gray"), t(friend ? o.user_name : "{ign}", "white"), t(" ได้ซื้อ ", "gray"), t(o.product_name || o.rank, "#ffc21a"),
    ...(friend ? [t(" ให้ ", "gray"), t("{ign}", "white")] : []), t(" ในเว็บ", "gray")]); // ไม่หนาและไม่ใส่ลิงก์ = ไม่ล้นเป็น 2 บรรทัดในแชท
}
// บอทรู้จักแค่ slip/manual/resend/test: เติมพ้อย = สลิปปกติ / ใช้พ้อยซื้อ = ให้ของเลยไม่มีสลิป
async function frostQueue(request, env) {
  const { results } = await env.DB.prepare(`SELECT id, rank, product_name, price, commands, CASE mode WHEN 'topup' THEN 'slip' WHEN 'points' THEN 'manual' ELSE mode END AS mode, mode IN ('slip', 'points') AS sale, note, by_name, ign, user_id, user_name, at, slip, slip_mime
    FROM frost_orders WHERE status = 'pending' ORDER BY id LIMIT 10`).all();
  return json({ orders: results.map(({ sale, ...o }) => (sale && o.commands && !/^frostgrant /i.test(o.commands) ? { ...o, commands: o.commands + "\n" + frostAnnounce(o) } : o)) }, 200, "*");
}
async function frostDone(request, env) {
  const b = await request.json().catch(() => null);
  if (!Number.isInteger(b?.id) || !["granted", "queued", "rejected"].includes(b?.status)) return json({ error: "bad" }, 400, "*");
  // trans_ref: บอทกันซ้ำด้วยสมุดของมันแล้ว (สลิปซ้ำ = rejected ไม่มี transRef = ไม่ชน UNIQUE)
  // พ้อย: เติม = เต็มจำนวน / ซื้อด้วยเงิน = คืน 5% / ใช้พ้อยซื้อแล้วส่งของไม่สำเร็จ = คืนพ้อย (เป็น 0)
  const upd = await env.DB.prepare(`UPDATE frost_orders SET status = ?, reason = ?, granted_as = ?, trans_ref = ?, amount = ?, sender = ?, slip = NULL,
    points = CASE WHEN ? = 'rejected' THEN 0 WHEN mode = 'topup' THEN CAST(price AS INTEGER) WHEN mode = 'slip' THEN CAST(COALESCE(?, price) / 20 AS INTEGER) ELSE points END
    WHERE id = ? AND status = 'pending'`)
    .bind(b.status, String(b.reason ?? "").slice(0, 1500), b.grantedAs ? String(b.grantedAs).slice(0, 32) : null,
      b.status === "rejected" || !b.transRef ? null : String(b.transRef).slice(0, 64), Number(b.amount) || null, String(b.sender ?? "").slice(0, 100), b.status, Number(b.amount) || null, b.id).run();
  // ซื้อยศให้ตัวเองสำเร็จ = จดยศใหม่ทันที (ไม่ต้องรอปลั๊กอิน) ซื้อยศถัดไปต่อจะได้ส่วนต่างที่ถูกต้อง
  if (upd.meta.changes && b.status !== "rejected") await env.DB.prepare(`UPDATE frost_ranks SET ranks = ranks || ',' || (SELECT rank FROM frost_orders WHERE id = ?1)
    WHERE EXISTS (SELECT 1 FROM frost_orders o JOIN frost_products p ON p.id = o.rank AND p.cat = 'rank' WHERE o.id = ?1 AND o.user_id = 'mc:' || frost_ranks.uuid AND lower(o.ign) = lower(frost_ranks.name))`).bind(b.id).run();
  return json({ ok: true }, 200, "*");
}
async function frostStaffSync(request, env) {
  const ids = (await request.json().catch(() => null))?.ids;
  if (!Array.isArray(ids) || ids.length > 500 || !ids.every((x) => /^\d{17,20}$/.test(x))) return json({ error: "bad" }, 400, "*");
  const now = Date.now();
  await env.DB.batch([env.DB.prepare("DELETE FROM frost_staff"), ...ids.map((id) => env.DB.prepare("INSERT INTO frost_staff (user_id, at) VALUES (?, ?)").bind(id, now))]);
  return json({ ok: true, n: ids.length }, 200, "*");
}

async function frostAdmin(request, env, allow, sub, url) {
  const { user, staff } = await frostIsStaff(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  if (!staff) return json({ error: "หน้านี้สำหรับทีมงานเท่านั้น", staff: false }, 403, allow);
  const M = request.method;
  if (M === "GET" && sub === "me") return json({ ok: true, name: user.name }, 200, allow);
  if (M === "GET" && sub === "products") {
    const { results } = await env.DB.prepare(`SELECT ${PUBLIC_COLS}, commands FROM frost_products ORDER BY hidden, sort, price DESC`).all();
    return json({ products: results }, 200, allow);
  }
  if (M === "POST" && sub === "products") {
    const b = await request.json().catch(() => null);
    const { p, error } = frostProductCheck(b);
    if (error) return json({ error }, 400, allow);
    let image; // undefined = ไม่เปลี่ยนรูป / null = ลบรูป / data URL = รูปใหม่ (หน้าเว็บย่อให้แล้ว)
    if (b.image === null) image = null;
    else if (typeof b.image === "string") {
      const m = b.image.match(/^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
      if (!m || m[2].length > 600_000) return json({ error: "รูปสินค้าต้องเป็น PNG/JPG/WEBP ไม่เกิน ~400KB" }, 400, allow);
      image = { mime: m[1], data: m[2] };
    }
    const now = Date.now();
    await env.DB.prepare(`INSERT INTO frost_products (id, cat, name, price, tag, perks, color, commands, sort, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET cat = excluded.cat, name = excluded.name, price = excluded.price, tag = excluded.tag, perks = excluded.perks, color = excluded.color,
        commands = excluded.commands, sort = excluded.sort, hidden = excluded.hidden, updated_at = excluded.updated_at`)
      .bind(p.id, p.cat, p.name, p.price, p.tag, p.perks, p.color, p.commands, p.sort, p.hidden, now).run();
    if (image !== undefined) await env.DB.prepare("UPDATE frost_products SET image = ?, image_mime = ? WHERE id = ?").bind(image?.data ?? null, image?.mime ?? null, p.id).run();
    return json({ ok: true, id: p.id }, 200, allow);
  }
  if (M === "GET" && sub === "orders") {
    const before = Number(url.searchParams.get("before")) || 2 ** 53, status = url.searchParams.get("status") ?? "";
    const { results } = await env.DB.prepare(`SELECT id, rank, product_name, ign, user_id, user_name, amount, price, status, reason, granted_as, trans_ref, at, mode, note, by_name, won
      FROM frost_orders WHERE id < ? AND (? = '' OR status = ?) ORDER BY id DESC LIMIT 100`).bind(before, status, status).all();
    // ยอดขาย = สลิปที่ผ่านแล้ว (ได้ของ / รอเข้าเกม) เวลาไทย
    const day = new Date(Date.now() + 7 * 3600e3); day.setUTCHours(0, 0, 0, 0);
    const today = day.getTime() - 7 * 3600e3, month = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1) - 7 * 3600e3;
    const sum = (since) => env.DB.prepare("SELECT COALESCE(SUM(amount), 0) AS baht, COUNT(*) AS n FROM frost_orders WHERE mode IN ('slip', 'topup') AND status IN ('granted', 'queued') AND at >= ?").bind(since).first();
    const [d, mo, all] = await Promise.all([sum(today), sum(month), sum(0)]);
    return json({ orders: results, totals: { today: d, month: mo, all } }, 200, allow);
  }
  // 🧪 ทดลองคำสั่ง (ยังไม่ต้องบันทึกสินค้า): บอทรันจริงในเซิร์ฟ แล้วเก็บข้อความที่เซิร์ฟตอบไว้ใน reason
  if (M === "POST" && sub === "test") {
    const b = await request.json().catch(() => null);
    const c = frostCommandsCheck(b?.commands, false), ign = frostIgn(b?.ign);
    if (c.error) return json({ error: c.error }, 400, allow);
    if (!ign) return json({ error: "ใส่ชื่อในเกมที่จะใช้ทดลอง" }, 400, allow);
    const out = await env.DB.prepare(`INSERT INTO frost_orders (rank, ign, user_id, user_name, at, status, product_name, commands, mode, note, by_name)
      VALUES ('test', ?, ?, ?, ?, 'pending', '🧪 ทดลองคำสั่ง', ?, 'test', ?, ?)`).bind(ign, user.id, user.name, Date.now(), frostRoll(c.commands).commands, String(b?.name ?? "").slice(0, 40), user.name).run();
    return json({ ok: true, id: out.meta.last_row_id }, 200, allow);
  }
  if (M === "GET" && sub === "order") {
    const o = await env.DB.prepare("SELECT id, status, reason, granted_as FROM frost_orders WHERE id = ?").bind(Number(url.searchParams.get("id")) || 0).first();
    return o ? json(o, 200, allow) : json({ error: "ไม่พบ" }, 404, allow);
  }
  if (M === "POST" && (sub === "give" || sub === "resend")) {
    const b = await request.json().catch(() => null);
    let product, ign, note = String(b?.note ?? "").trim().slice(0, 200), userId = user.id, userName = user.name;
    if (sub === "resend") {
      const o = await env.DB.prepare("SELECT * FROM frost_orders WHERE id = ?").bind(Number(b?.id) || 0).first();
      if (!o || !o.commands) return json({ error: "ไม่พบออเดอร์นี้" }, 404, allow);
      if (o.status === "pending") return json({ error: "ออเดอร์นี้ยังรอบอทอยู่" }, 409, allow);
      if (o.mode === "topup") return json({ error: "ออเดอร์เติมพ้อยไม่มีของให้ส่งซ้ำ" }, 409, allow);
      if (o.status === "rejected" && o.mode === "points") return json({ error: "ออเดอร์นี้คืนพ้อยให้ลูกค้าแล้ว ส่งของซ้ำไม่ได้" }, 409, allow);
      if (o.status === "rejected" && o.mode === "slip") return json({ error: "สลิปไม่ผ่าน ส่งของซ้ำไม่ได้ (ใช้ ให้ของ แทนถ้าจะให้จริง)" }, 409, allow);
      product = { id: o.rank, name: o.product_name, commands: o.commands, price: o.price, won: o.won }; ign = o.ign; userId = o.user_id; userName = o.user_name;
      note = `ส่งซ้ำจาก #${o.id}` + (note ? " · " + note : "");
    } else {
      product = await env.DB.prepare("SELECT id, name, price, commands FROM frost_products WHERE id = ?").bind(String(b?.product ?? "")).first();
      ign = frostIgn(b?.ign);
      if (!product) return json({ error: "เลือกสินค้า" }, 400, allow);
      if (!ign) return json({ error: "ชื่อในเกมไม่ถูกต้อง" }, 400, allow);
    }
    const roll = frostRoll(product.commands); // ส่งซ้ำ = คำสั่งเดิมที่สุ่มไว้แล้ว ไม่สุ่มใหม่
    const out = await env.DB.prepare(`INSERT INTO frost_orders (rank, ign, user_id, user_name, at, status, product_name, price, commands, won, mode, note, by_name)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`).bind(product.id, ign, userId, userName, Date.now(), product.name, product.price, roll.commands, product.won ?? roll.won, sub === "give" ? "manual" : "resend", note, user.name).run();
    return json({ ok: true, id: out.meta.last_row_id }, 200, allow);
  }
  return json({ error: "not found" }, 404, allow);
}

// ---- ล็อกอินด้วยบัญชีมายคราฟ (ปลั๊กอิน FrostLink ในเซิร์ฟ: /web <โค้ด>) ----
const LINK_MS = 5 * 60e3;
async function frostLinkStart(env, allow) {
  const now = Date.now();
  if (Math.random() < 0.1) await env.DB.prepare("DELETE FROM frost_links WHERE at < ?").bind(now - LINK_MS).run();
  const poll = randomHex(32);
  for (let i = 0; i < 5; i++) { // โค้ดซ้ำกับที่ยังไม่หมดอายุ = สุ่มใหม่
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
    const busy = await env.DB.prepare("SELECT 1 FROM frost_links WHERE code = ? AND at > ?").bind(code, now - LINK_MS).first();
    if (busy) continue;
    await env.DB.prepare("INSERT OR REPLACE INTO frost_links (code, poll, at) VALUES (?, ?, ?)").bind(code, await sha(poll), now).run();
    return json({ code, poll, expires_in: LINK_MS / 1000 }, 200, allow);
  }
  return json({ error: "ลองใหม่อีกครั้ง" }, 503, allow);
}
// ปลั๊กอินยืนยัน: โค้ดถูก + ยังไม่หมดอายุ + ยังไม่ถูกใช้ → สร้าง session ของตัวละครนี้ เก็บรอหน้าเว็บมารับ
export const frostMcName = (s) => (/^\.?[A-Za-z0-9_]{1,17}$/.test(String(s ?? "")) ? String(s) : null);
async function frostLinkConfirm(request, env) {
  const b = await request.json().catch(() => null);
  const code = String(b?.code ?? "").trim(), name = frostMcName(b?.name), uuid = String(b?.uuid ?? "").toLowerCase();
  if (!/^\d{6}$/.test(code) || !name || !/^[0-9a-f-]{32,36}$/.test(uuid)) return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400, "*");
  const now = Date.now();
  const row = await env.DB.prepare("SELECT code FROM frost_links WHERE code = ? AND at > ? AND session IS NULL").bind(code, now - LINK_MS).first();
  if (!row) return json({ error: "โค้ดไม่ถูกต้องหรือหมดอายุ กดขอโค้ดใหม่บนเว็บ" }, 404, "*");
  const token = randomHex(32);
  // Java = หัวจาก UUID / Bedrock (Floodgate) = ไม่มีสกินที่ mc-heads รู้จัก ใช้หัวตามชื่อแทน
  const avatar = `https://mc-heads.net/avatar/${name.startsWith(".") ? "MHF_Steve" : uuid.replace(/-/g, "")}/64`;
  await env.DB.prepare("INSERT INTO sessions (token, user_id, name, avatar, at, exp) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(await sha(token), "mc:" + uuid, name, avatar, now, now + SESSION_MS).run();
  await env.DB.prepare("UPDATE frost_links SET uuid = ?, name = ?, session = ? WHERE code = ?").bind(uuid, name, token, code).run();
  return json({ ok: true }, 200, "*");
}
async function frostLinkPoll(env, allow, poll) {
  if (!/^[0-9a-f]{64}$/.test(poll)) return json({ error: "bad" }, 400, allow);
  const row = await env.DB.prepare("SELECT code, at, session, name FROM frost_links WHERE poll = ?").bind(await sha(poll)).first();
  if (!row || row.at < Date.now() - LINK_MS) return json({ error: "โค้ดหมดอายุ กดขอโค้ดใหม่", expired: true }, 410, allow);
  if (!row.session) return json({ pending: true }, 200, allow);
  await env.DB.prepare("DELETE FROM frost_links WHERE code = ?").bind(row.code).run(); // รับ session ได้ครั้งเดียว
  return json({ token: row.session, name: row.name }, 200, allow);
}
const frostLinkAuth = (request, env) => { const t = bearer(request); return !!env.FROST_LINK_SECRET && t.length === env.FROST_LINK_SECRET.length && timingSafeEq(t, env.FROST_LINK_SECRET); };

async function frostRoutes(request, env, allow, origin, url) {
  const { pathname } = url, M = request.method;
  if (M === "GET" && pathname === "/frost/products") {
    const { results } = await env.DB.prepare(`SELECT ${PUBLIC_COLS}, commands FROM frost_products WHERE hidden = 0 ORDER BY sort, price DESC`).all();
    return json({ products: results.map(({ commands, ...p }) => ({ ...p, spins: frostSpins(commands) })) }, 200, allow);
  }
  const img = pathname.match(/^\/frost\/img\/([a-z0-9-]{2,32})$/);
  if (M === "GET" && img) {
    const r = await env.DB.prepare("SELECT image, image_mime FROM frost_products WHERE id = ?").bind(img[1]).first();
    if (!r?.image) return new Response("not found", { status: 404 });
    return new Response(Uint8Array.from(atob(r.image), (c) => c.charCodeAt(0)), { headers: { "Content-Type": r.image_mime, "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" } });
  }
  if (M === "GET" && pathname === "/frost/qr") {
    const price = Number(url.searchParams.get("price"));
    const payload = price >= 1 && price <= 100000 && env.PROMPTPAY_ID ? promptpayPayload(env.PROMPTPAY_ID, price) : null;
    return payload ? json({ payload }, 200, allow) : json({ error: "ระบบ QR ยังไม่พร้อม แจ้งทีมงานในดิส" }, 503, allow);
  }
  if (M === "GET" && pathname === "/frost/my") return frostMy(request, env, allow);
  if (M === "POST" && pathname === "/frost/link/start") return ORIGINS.has(origin) ? frostLinkStart(env, allow) : json({ error: "origin" }, 403, allow);
  if (M === "GET" && pathname === "/frost/link/poll") return frostLinkPoll(env, allow, url.searchParams.get("poll") ?? "");
  if (M === "POST" && pathname === "/frost/link/rank") return frostLinkAuth(request, env) ? frostRankSync(request, env) : json({ error: "unauthorized" }, 401, "*");
  if (M === "POST" && pathname === "/frost/link") return frostLinkAuth(request, env) ? frostLinkConfirm(request, env) : json({ error: "unauthorized" }, 401, "*");
  if (M === "POST" && pathname === "/frost/points/buy") return ORIGINS.has(origin) ? frostPointsBuy(request, env, allow) : json({ error: "origin" }, 403, allow);
  if (M === "POST" && pathname === "/frost/slip") return ORIGINS.has(origin) ? frostSlip(request, env, allow) : json({ error: "origin" }, 403, allow);
  if (["/frost/queue", "/frost/done", "/frost/staff"].includes(pathname)) {
    if (!frostBot(request, env)) return json({ error: "unauthorized" }, 401, "*");
    if (pathname === "/frost/staff") return frostStaffSync(request, env);
    return M === "POST" ? frostDone(request, env) : frostQueue(request, env);
  }
  if (pathname.startsWith("/frost/admin/")) {
    if (M !== "GET" && !ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
    return frostAdmin(request, env, allow, pathname.slice("/frost/admin/".length), url);
  }
  return null;
}

// แก้ใบ (รอตรวจ / เรียกสัมภาษณ์ / ผ่านแล้ว): เขียนทับการ์ดเดิมในห้องใบสมัคร + ข้อมูลใน D1
// ช่องที่บอทเขียน (📞 ✅ ✏️ แก้:) สี หัวการ์ด และปุ่ม = ของการ์ดเดิม สถานะไม่หาย
const KENTO_EDITED = "แก้ไขโดยผู้สมัคร"; // ท้ายการ์ด = ป้าย ✏️ แก้แล้ว ในหลังบ้าน
export const KENTO_EDITABLE = ["pending", "call", "ok"]; // ไม่ผ่าน = ส่งใบใหม่แทน
export function kentoEditedCard(card, user, f, status) {
  const msg = kentoMessage(user, f), e = msg.embeds[0], old = card?.embeds?.[0] ?? {}, labels = new Set(KENTO_FIELDS.map(([, l]) => l));
  e.fields.push(...(old.fields ?? []).filter((x) => !labels.has(x.name)));
  if (old.color != null) e.color = old.color;
  if (old.title) e.title = old.title.replace(/ใบสมัคร: .*$/, "ใบสมัคร: " + f.charName);
  if (!e.footer.text.includes(KENTO_EDITED)) e.footer.text += " · " + KENTO_EDITED;
  if (card) msg.components = card.components ?? [];
  msg.content = status === "pending" ? "✏️ ผู้สมัครแก้ใบสมัครแล้ว รอทีมงานตรวจ" : card?.content ?? "";
  return msg;
}
async function kentoEdit(env, bot, user, f, mine, allow) {
  const row = await env.DB.prepare("SELECT channel_id, msg_id FROM kento_apply WHERE user_id = ?").bind(user.id).first();
  if (f.group !== mine.data?.group && mine.status !== "pending") return json({ error: "ทีมงานตรวจใบแล้ว ย้ายกลุ่มเองไม่ได้ ติดต่อทีมงานในดิสนะ" }, 409, allow); // ยศกลุ่มในดิสไม่ย้ายตาม
  if (f.group !== mine.data?.group && KENTO_LIMIT[f.group]) { // ย้ายกลุ่ม: กลุ่มใหม่ต้องยังมีที่ (การ์ดเรายังนับอยู่กลุ่มเดิม)
    const roles = await bot("GET", `/guilds/${KENTO_GUILD}/roles`).then((r) => r.json());
    slotCache = { at: Date.now(), data: await kentoSlots(bot, roles, { id: row.channel_id }) };
    if (!slotCache.data[f.group].left) return json({ error: `กลุ่ม ${f.group} เต็มแล้ว (${KENTO_LIMIT[f.group]} คน) เลือกกลุ่มอื่นนะ`, slots: slotCache.data }, 409, allow);
  }
  const r = await bot("PATCH", `/channels/${row.channel_id}/messages/${row.msg_id}`, kentoEditedCard(mine.card, user, f, mine.status));
  if (!r.ok) { console.error("kento edit", r.status, await r.text()); return json({ error: "แก้การ์ดในดิสไม่สำเร็จ ลองใหม่อีกทีนะ" }, 502, allow); }
  slotCache.at = 0;
  await env.DB.prepare("UPDATE kento_apply SET data = ? WHERE user_id = ?").bind(JSON.stringify(f), user.id).run();
  return json({ ok: true, edited: true }, 200, allow);
}
async function kentoApply(request, env, allow) {
  const user = await sessionUser(request, env);
  if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
  if (Number(request.headers.get("Content-Length") ?? 0) > 32 * 1024) return json({ error: "ข้อความยาวเกินไป" }, 413, allow);
  const body = await request.json().catch(() => null);
  const { f, error } = kentoCheck(body);
  if (error) return json({ error }, 400, allow);
  if (!env.KENTO_BOT_TOKEN) return json({ error: "ระบบรับสมัครยังไม่พร้อม บอกทีมงานหน่อยนะ" }, 503, allow);

  const bot = kentoBot(env);
  // ส่งใหม่ได้เมื่อใบเดิมไม่ผ่าน (แก้ตามที่ทีมงานบอก) หรือทีมงานลบการ์ดทิ้ง / ใบที่ยังรอตรวจ = ห้ามส่งซ้ำ (กันสแปมห้องทีมงาน)
  const mine = await kentoMine(env, user, bot);
  if (body?.edit === true) return KENTO_EDITABLE.includes(mine.status) ? kentoEdit(env, bot, user, f, mine, allow)
    : json({ error: "ใบนี้แก้ไม่ได้แล้ว ส่งใบใหม่ได้เลยนะ" }, 409, allow);
  if (mine.status === "pending") return json({ error: "ใบสมัครของคุณรอทีมงานตรวจอยู่นะ ยังส่งซ้ำไม่ได้" }, 429, allow);
  if (mine.status === "call") return json({ error: "คุณได้รับเรียกสัมภาษณ์แล้ว ดูวัน-เวลาใน DM จากบอทนะ" }, 409, allow);

  const mem = await bot("GET", `/guilds/${KENTO_GUILD}/members/${user.id}`);
  if (mem.status === 404) return json({ error: "ต้องเข้าดิส KENTO ACADEMY ก่อนถึงจะสมัครได้นะ", notMember: true }, 403, allow);
  if (!mem.ok) { console.error("kento member", mem.status, await mem.text()); return json({ error: "เช็คข้อมูลจากดิสไม่ได้ ลองใหม่อีกทีนะ" }, 502, allow); }
  const [have, roles, chans] = await Promise.all([mem.json(), bot("GET", `/guilds/${KENTO_GUILD}/roles`).then((r) => r.json()), bot("GET", `/guilds/${KENTO_GUILD}/channels`).then((r) => r.json())]);
  const named = (rx) => roles.some((r) => rx.test(r.name) && have.roles.includes(r.id));
  if (named(/นักแสดง|สอบผ่าน/)) return json({ error: "คุณสอบผ่านเข้าโปรเจคแล้วน้า ไม่ต้องสมัครใหม่" }, 409, allow);
  if (named(/รอสัมภาษณ์/)) return json({ error: "คุณได้รับเรียกสัมภาษณ์แล้ว ดูวัน-เวลาใน DM จากบอทนะ" }, 409, allow);
  if (named(/Blacklist|BLACKLIST/)) return json({ error: "ติด Blacklist อยู่ สมัครไม่ได้ ติดต่อทีมงานในดิสนะ" }, 403, allow);
  const room = chans.find?.((c) => c.name === KENTO_ROOM && c.type === 0);
  if (!room) return json({ error: "ทีมงานยังไม่ได้เปิดห้องรับใบสมัคร บอกทีมงานหน่อยนะ" }, 503, allow);
  if (KENTO_LIMIT[f.group]) {
    slotCache = { at: Date.now(), data: await kentoSlots(bot, roles, room) }; // นับสด ๆ ตอนส่ง ไม่ใช้ของเก่า
    if (!slotCache.data[f.group].left) return json({ error: `กลุ่ม ${f.group} เต็มแล้ว (${KENTO_LIMIT[f.group]} คน) เลือกกลุ่มอื่นนะ`, slots: slotCache.data }, 409, allow);
  }

  const sent = await bot("POST", `/channels/${room.id}/messages`, kentoMessage(user, f));
  if (!sent.ok) { console.error("kento post", sent.status, await sent.text()); return json({ error: "ส่งเข้าดิสไม่สำเร็จ ลองใหม่อีกทีนะ" }, 502, allow); }
  slotCache.at = 0; // ใบใหม่ = ที่ว่างเปลี่ยน
  const card = await sent.json();
  await env.DB.prepare(`INSERT INTO kento_apply (user_id, at, data, channel_id, msg_id) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET at = excluded.at, data = excluded.data, channel_id = excluded.channel_id, msg_id = excluded.msg_id`)
    .bind(user.id, Date.now(), JSON.stringify(f), room.id, card.id).run();
  return json({ ok: true }, 200, allow);
}

export default {
  async scheduled(event, env) {
    await autoApprove(env).catch((e) => console.error("autoApprove", e)); // พัง (เช่น GitHub 409) = รอบหน้าลองใหม่เอง
  },
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allow = ORIGINS.has(origin) ? origin : SITE;
    if (request.method === "OPTIONS") return json(null, 204, allow);
    const url = new URL(request.url);
    const { pathname, searchParams } = url;
    // กันยิงรัว (DDoS/สคริปต์): นับต่อ IP ในหน่วยความจำของ Cloudflare ไม่แตะฐานข้อมูล
    // ปกติ 300 ครั้ง/นาที, ล็อกอิน 10 ครั้ง/นาที (ทุกครั้งเขียนฐานข้อมูล)
    const limiter = pathname.startsWith("/auth/login") || pathname.startsWith("/auth/callback") ? env.RL_AUTH : env.RL;
    if (limiter && !(await limiter.limit({ key: request.headers.get("CF-Connecting-IP") ?? "?" })).success)
      return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);

    try {
      if (request.method === "GET" && pathname === "/auth/login") return await authLogin(request, env, url);
      if (request.method === "GET" && pathname === "/auth/callback") return await authCallback(request, env, url);
      if (request.method === "GET" && pathname === "/auth/me") {
        const user = await sessionUser(request, env);
        return user ? json(user, 200, allow) : json({ error: "ยังไม่ได้ล็อกอิน" }, 401, allow);
      }
      if (request.method === "POST" && pathname === "/auth/logout") {
        const token = bearer(request);
        if (SESSION_RX.test(token)) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(await sha(token)).run();
        return json(null, 204, allow);
      }
      if (pathname.startsWith("/admin/gh/")) {
        const user = await sessionUser(request, env);
        if (!user?.admin) return json({ error: "ต้องล็อกอิน Discord ด้วยบัญชีแอดมิน" }, 401, allow);
        return await ghProxy(request, env, pathname.slice("/admin/gh/".length), allow, user);
      }
      // หลังบ้าน: ประวัติ ล่าสุดก่อน ทีละ 100 (?before=id = หน้าถัดไป, ?kind= กรองประเภท)
      if (request.method === "GET" && pathname === "/admin-log") {
        if (!(await isAdmin(request, env))) return json({ error: "ต้องเป็นแอดมิน" }, 401, allow);
        const before = Number(searchParams.get("before")) || 2 ** 53, kind = searchParams.get("kind") ?? "";
        const { results } = await env.DB.prepare("SELECT id, at, who, kind, text FROM admin_log WHERE id < ? AND (? = '' OR kind = ?) ORDER BY id DESC LIMIT 100")
          .bind(before, kind, kind).all();
        return json({ log: results }, 200, allow);
      }

      if (pathname.startsWith("/frost/")) { const r = await frostRoutes(request, env, allow, origin, url); if (r) return r; }
      if (request.method === "GET" && pathname === "/kento/slots") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        if (!env.KENTO_BOT_TOKEN) return json({ error: "ยังไม่พร้อม" }, 503, allow);
        return json(await kentoSlotsCached(env), 200, allow);
      }
      if (request.method === "GET" && pathname === "/kento/my") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        const user = await sessionUser(request, env);
        if (!user) return json({ error: "ล็อกอินด้วย Discord ก่อนนะ", login: true }, 401, allow);
        if (!env.KENTO_BOT_TOKEN) return json({ status: "none" }, 200, allow);
        const { card, ...mine } = await kentoMine(env, user, kentoBot(env));
        return json(mine, 200, allow);
      }
      if (request.method === "GET" && pathname === "/kento/admin") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        return await kentoAdmin(request, env, allow);
      }
      if (request.method === "POST" && pathname === "/kento/delete") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        return await kentoDelete(request, env, allow);
      }
      if (request.method === "POST" && pathname === "/kento/apply") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        return await kentoApply(request, env, allow);
      }
      if (request.method === "POST" && pathname === "/upload") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        if (await overLimit(env, request)) return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);
        return await upload(request, env, allow);
      }

      // ฟอร์มสมัคร/หลังบ้าน: ?handle=@ช่อง → { playlists: [{ title, id }] } (เบราว์เซอร์อ่าน YouTube เองไม่ได้ ติด CORS)
      if (request.method === "GET" && pathname === "/yt-playlists") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        const handle = searchParams.get("handle") ?? "";
        if (!/^@[\w.\-]{3,30}$/.test(handle)) return json({ error: "ใส่ลิงก์ช่องแบบ youtube.com/@ชื่อช่อง ก่อนนะ" }, 400, allow);
        const playlists = await channelPlaylists(handle, env);
        return playlists ? json({ playlists }, 200, allow) : json({ error: "หาช่อง " + handle + " ใน YouTube ไม่เจอ" }, 404, allow);
      }

      // ช่อง TikTok: ?handle=@ช่อง → { name, avatar (data: URL), videos: [{ id, desc }] } ใช้พรีวิวในฟอร์มสมัคร + คลิปในหน้าช่อง
      if (request.method === "GET" && pathname === "/tiktok") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        const handle = "@" + (searchParams.get("handle") ?? "").replace(/^@/, "");
        if (!/^@[\w.\-]{3,30}$/.test(handle)) return json({ error: "ใส่ลิงก์ช่องแบบ tiktok.com/@ชื่อช่อง ก่อนนะ" }, 400, allow);
        const p = await tiktokProfile(handle, env);
        if (!p) return json({ error: "หาช่อง " + handle + " ใน TikTok ไม่เจอ" }, 404, allow);
        const a = searchParams.has("avatar") ? await tiktokAvatar(p.avatarUrl) : null; // รูปเฉพาะตอนขอ (ฟอร์มสมัคร)
        return json({ name: p.name, avatar: a ? `data:${a.mime};base64,${a.b64}` : "", videos: p.videos }, 200, allow);
      }

      // หลังบ้าน: ดูคิว / ดูรูป / ลบออกจากคิว (อนุมัติ = หลังบ้านเอารูปขึ้น GitHub เองแล้วค่อยลบจากคิว)
      if (request.method === "POST" && pathname === "/apply") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        if (await overLimit(env, request)) return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);
        return await apply(request, env, allow);
      }
      // หลังบ้าน: คำขอลงช่อง (อนุมัติ = หลังบ้านเพิ่มช่องลง data.js เองแล้วค่อยลบออกจากคิว)
      if (pathname === "/applications" || pathname.startsWith("/applications/")) {
        if (!(await isAdmin(request, env))) return json({ error: "ต้องเป็นแอดมิน" }, 401, allow);
        const id = pathname.slice("/applications/".length);
        if (request.method === "GET" && !id) {
          const { results } = await env.DB.prepare("SELECT id, data, avatar_mime, user_id, user_name, at FROM applications ORDER BY at").all();
          return json({ applications: results.map((r) => ({ ...r, data: JSON.parse(r.data) })) }, 200, allow);
        }
        if (request.method === "GET" && id) {
          const row = await env.DB.prepare("SELECT avatar, avatar_mime FROM applications WHERE id = ?").bind(id).first();
          return row ? json({ mime: row.avatar_mime, data: row.avatar }, 200, allow) : json({ error: "not found" }, 404, allow);
        }
        if (request.method === "DELETE" && id) {
          // ?r=reject = แอดมินกดไม่ผ่าน (อนุมัติ = ประวัติมาจากการบันทึก data.js อยู่แล้ว)
          const row = searchParams.get("r") === "reject" && await env.DB.prepare("SELECT data, user_name FROM applications WHERE id = ?").bind(id).first();
          if (row) await logEvent(env, await adminName(request, env), "channel", `ไม่ผ่าน: ใบสมัครช่อง ${JSON.parse(row.data).name} ของ ${row.user_name}`);
          await env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(id).run();
          return json(null, 204, allow);
        }
      }

      if (request.method === "POST" && pathname === "/shop") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        if (await overLimit(env, request)) return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);
        return await shop(request, env, allow);
      }
      if (request.method === "GET" && pathname === "/my-shops") return await myShops(request, env, allow);
      if (request.method === "GET" && pathname.startsWith("/my-shops/")) return await myShopImages(request, env, allow, pathname.slice("/my-shops/".length));
      // หลังบ้าน: โฆษณาร้านที่รอตรวจ
      if (pathname === "/shop-requests" || pathname.startsWith("/shop-requests/")) {
        if (!(await isAdmin(request, env))) return json({ error: "ต้องเป็นแอดมิน" }, 401, allow);
        const id = pathname.slice("/shop-requests/".length);
        if (request.method === "GET" && !id) {
          const { results } = await env.DB.prepare("SELECT id, COALESCE(shop_id, id) AS shop_id, data, user_id, user_name, at FROM shop_requests ORDER BY at").all();
          return json({ shops: results.map((r) => ({ ...r, data: JSON.parse(r.data) })) }, 200, allow);
        }
        if (request.method === "GET" && id) {
          const row = await env.DB.prepare("SELECT image, image_mime FROM shop_requests WHERE id = ?").bind(id).first();
          if (!row) return json({ error: "not found" }, 404, allow);
          const { results } = await env.DB.prepare("SELECT image, mime FROM shop_images WHERE req_id = ? ORDER BY idx").bind(id).all();
          // images ว่าง = คำขอแก้ไขที่ใช้รูปเดิมของร้าน / image ในแถวหลัก = คำขอแบบเก่า (รูปเดียว)
          const images = row.image ? [{ mime: row.image_mime, data: row.image }] : results.map((r) => ({ mime: r.mime, data: r.image }));
          return json({ images }, 200, allow);
        }
        if (request.method === "DELETE" && id) {
          const row = searchParams.get("r") === "reject" && await env.DB.prepare("SELECT data, user_name FROM shop_requests WHERE id = ?").bind(id).first();
          if (row) await logEvent(env, await adminName(request, env), "shop", `ไม่ผ่าน: โฆษณาร้าน ${JSON.parse(row.data).name} ของ ${row.user_name}`);
          await env.DB.batch([env.DB.prepare("DELETE FROM shop_requests WHERE id = ?").bind(id), env.DB.prepare("DELETE FROM shop_images WHERE req_id = ?").bind(id)]);
          return json(null, 204, allow);
        }
      }

      if (pathname === "/uploads" || pathname.startsWith("/uploads/")) {
        if (!(await isAdmin(request, env))) return json({ error: "ต้องเป็นแอดมิน" }, 401, allow);
        const id = pathname.slice("/uploads/".length);
        if (request.method === "GET" && pathname === "/uploads") {
          const { results } = await env.DB.prepare("SELECT id, gallery, artist, mime, at, user_id, user_name, style, nsfw FROM uploads ORDER BY at").all();
          return json({ uploads: results }, 200, allow);
        }
        if (request.method === "GET" && id) {
          const row = await env.DB.prepare("SELECT mime, data FROM uploads WHERE id = ?").bind(id).first();
          if (!row) return json({ error: "not found" }, 404, allow);
          return json({ mime: row.mime, data: row.data }, 200, allow);
        }
        if (request.method === "DELETE" && id) {
          const row = searchParams.get("r") === "reject" && await env.DB.prepare("SELECT artist, gallery, user_name FROM uploads WHERE id = ?").bind(id).first();
          if (row) await logEvent(env, await adminName(request, env), "fanart", `ไม่ผ่าน: แฟนอาร์ตของ ${row.artist} (${row.gallery}) ส่งโดย ${row.user_name ?? "-"}`);
          await env.DB.prepare("DELETE FROM uploads WHERE id = ?").bind(id).run();
          return json(null, 204, allow);
        }
      }

      if (request.method === "GET" && pathname === "/likes") {
        const { results } = await env.DB.prepare("SELECT src, n FROM likecount WHERE n > 0").all();
        const voter = searchParams.get("voter") ?? "";
        const mine = ID.test(voter)
          ? (await env.DB.prepare("SELECT src FROM likes WHERE voter = ?").bind(voter).all()).results.map((r) => r.src)
          : [];
        return json({ counts: Object.fromEntries(results.map((r) => [r.src, r.n])), mine }, 200, allow);
      }

      if (request.method === "POST" && (pathname === "/like" || pathname === "/view")) {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        const body = await request.json().catch(() => ({}));
        if (await overLimit(env, request)) return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);

        if (pathname === "/like") {
          const { src, voter } = body;
          const on = body.on !== false;
          if (typeof src !== "string" || !ID.test(voter ?? "")) return json({ error: "bad request" }, 400, allow);
          if (!(await knownSrc()).has(src)) return json({ error: "ไม่มีรูปนี้" }, 404, allow);
          // นับเพิ่ม/ลดเฉพาะตอนสถานะเปลี่ยนจริง กดซ้ำก็ไม่เพิ่ม
          const change = on
            ? await env.DB.prepare("INSERT OR IGNORE INTO likes (src, voter, at) VALUES (?, ?, ?)").bind(src, voter, Date.now()).run()
            : await env.DB.prepare("DELETE FROM likes WHERE src = ? AND voter = ?").bind(src, voter).run();
          if (change.meta.changes) {
            await env.DB.prepare("INSERT INTO likecount (src, n) VALUES (?, ?) ON CONFLICT(src) DO UPDATE SET n = max(0, n + ?)")
              .bind(src, on ? 1 : 0, on ? 1 : -1).run();
          }
          const row = await env.DB.prepare("SELECT n FROM likecount WHERE src = ?").bind(src).first();
          return json({ src, n: row?.n ?? 0, on }, 200, allow);
        }

        // /view: นับ 1 ครั้งต่อเบราว์เซอร์ต่อวัน
        const { visitor } = body;
        if (!ID.test(visitor ?? "")) return json({ error: "bad request" }, 400, allow);
        const day = today();
        const seen = await env.DB.prepare("INSERT OR IGNORE INTO views (day, visitor) VALUES (?, ?)").bind(day, visitor).run();
        if (seen.meta.changes) {
          await env.DB.batch(["total", `day:${day}`].map((k) =>
            env.DB.prepare("INSERT INTO stats (key, n) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET n = n + 1").bind(k)));
        }
        const { results } = await env.DB.prepare("SELECT key, n FROM stats WHERE key IN ('total', ?)").bind(`day:${day}`).all();
        const get = (k) => results.find((r) => r.key === k)?.n ?? 0;
        return json({ total: get("total"), today: get(`day:${day}`) }, 200, allow);
      }

      return json({ error: "not found" }, 404, allow);
    } catch (err) {
      console.error(err);
      return json({ error: "server" }, 500, allow);
    }
  },
};
