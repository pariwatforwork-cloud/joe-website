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
// voter/visitor = รหัสสุ่มที่เบราว์เซอร์สร้างเก็บไว้เอง (ไม่ใช่ข้อมูลส่วนตัว)

const SITE = "https://phuakphi.site";
const ORIGINS = new Set([SITE, "https://www.phuakphi.site", "https://pariwatforwork-cloud.github.io", "http://localhost:8642"]);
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
