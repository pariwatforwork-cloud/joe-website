// API หัวใจแฟนอาร์ต + ยอดเข้าชม (Cloudflare Worker + ฐานข้อมูล D1)
// เว็บ phuakphi.site เป็นไฟล์นิ่งบน GitHub Pages เลยเก็บตัวเลขเองไม่ได้ ตัวนี้เป็นที่เก็บกลาง
//   GET  /likes?voter=<id>       -> { counts: { "<src>": n }, mine: ["<src>"] }
//   POST /like  { src, voter, on } -> { src, n, on }
//   POST /view  { visitor }        -> { total, today }
//   POST /upload (form: file, artist, gallery) -> เข้าคิวรออนุมัติ
//   GET /uploads, GET|DELETE /uploads/<id>   -> หลังบ้าน (ต้องมี GitHub token แอดมิน)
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
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin",
  },
});

// รูปที่มีอยู่จริงบนเว็บเท่านั้นที่กดหัวใจได้ (กันคนยิงชื่อมั่ว ๆ เข้าฐานข้อมูล)
async function knownSrc() {
  const lists = await Promise.all(["fanart.json", "fanart-earth.json"].map((f) =>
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
const GALLERIES = new Set(["fanart.json", "fanart-earth.json"]);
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

// แอดมิน = คนที่ถือ GitHub token ที่มีสิทธิ์เขียน repo เว็บ (token เดียวกับที่ใช้ในหลังบ้าน) ไม่ต้องมีรหัสใหม่
async function isAdmin(request) {
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const r = await fetch("https://api.github.com/repos/pariwatforwork-cloud/joe-website", {
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "User-Agent": "phuakphi-api" },
  });
  return r.ok && (await r.json()).permissions?.push === true;
}

async function upload(request, env, allow) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const artist = String(form?.get("artist") ?? "").trim().slice(0, 60);
  const gallery = String(form?.get("gallery") ?? "");
  if (!file || typeof file === "string" || !artist || !GALLERIES.has(gallery)) return json({ error: "ใส่รูป ชื่อคนวาด และเลือกแกลเลอรีให้ครบ" }, 400, allow);
  if (file.size > UPLOAD_MAX) return json({ error: "รูปใหญ่เกินไป" }, 413, allow);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) return json({ error: "รองรับเฉพาะรูป png, jpg, gif, webp" }, 415, allow);

  const ip = await ipHash(env, request);
  const now = Date.now();
  const { mine, all } = await env.DB.prepare("SELECT (SELECT count(*) FROM uploads WHERE ip = ? AND at > ?) AS mine, (SELECT count(*) FROM uploads) AS all_")
    .bind(ip, now - 3600e3).first().then((r) => ({ mine: r.mine, all: r.all_ }));
  if (mine >= UPLOADS_PER_HOUR) return json({ error: "ส่งได้ชั่วโมงละ 5 รูป รอสักพักนะ" }, 429, allow);
  if (all >= QUEUE_MAX) return json({ error: "คิวรอตรวจเต็มแล้ว ลองใหม่ภายหลังนะ" }, 503, allow);

  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO uploads (id, gallery, artist, mime, data, ip, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(id, gallery, artist, mime, toB64(bytes), ip, now).run();
  return json({ ok: true, id }, 200, allow);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allow = ORIGINS.has(origin) ? origin : SITE;
    if (request.method === "OPTIONS") return json(null, 204, allow);
    const { pathname, searchParams } = new URL(request.url);

    try {
      if (request.method === "POST" && pathname === "/upload") {
        if (!ORIGINS.has(origin)) return json({ error: "origin" }, 403, allow);
        if (await overLimit(env, request)) return json({ error: "ช้าลงหน่อยนะ" }, 429, allow);
        return await upload(request, env, allow);
      }

      // หลังบ้าน: ดูคิว / ดูรูป / ลบออกจากคิว (อนุมัติ = หลังบ้านเอารูปขึ้น GitHub เองแล้วค่อยลบจากคิว)
      if (pathname === "/uploads" || pathname.startsWith("/uploads/")) {
        if (!(await isAdmin(request))) return json({ error: "ต้องใช้ GitHub token ของแอดมิน" }, 401, allow);
        const id = pathname.slice("/uploads/".length);
        if (request.method === "GET" && pathname === "/uploads") {
          const { results } = await env.DB.prepare("SELECT id, gallery, artist, mime, at FROM uploads ORDER BY at").all();
          return json({ uploads: results }, 200, allow);
        }
        if (request.method === "GET" && id) {
          const row = await env.DB.prepare("SELECT mime, data FROM uploads WHERE id = ?").bind(id).first();
          if (!row) return json({ error: "not found" }, 404, allow);
          return json({ mime: row.mime, data: row.data }, 200, allow);
        }
        if (request.method === "DELETE" && id) {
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
