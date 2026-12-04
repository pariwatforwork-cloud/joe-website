// API หัวใจแฟนอาร์ต + ยอดเข้าชม (Cloudflare Worker + ฐานข้อมูล D1)
// เว็บ phuakphi.site เป็นไฟล์นิ่งบน GitHub Pages เลยเก็บตัวเลขเองไม่ได้ ตัวนี้เป็นที่เก็บกลาง
//   GET  /likes?voter=<id>       -> { counts: { "<src>": n }, mine: ["<src>"] }
//   POST /like  { src, voter, on } -> { src, n, on }
//   POST /view  { visitor }        -> { total, today }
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
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  },
});

// รูปที่มีอยู่จริงบนเว็บเท่านั้นที่กดหัวใจได้ (กันคนยิงชื่อมั่ว ๆ เข้าฐานข้อมูล)
async function knownSrc() {
  const lists = await Promise.all(["fanart.json", "fanart-earth.json"].map((f) =>
    fetch(`${SITE}/${f}`, { cf: { cacheTtl: 300, cacheEverything: true } }).then((r) => (r.ok ? r.json() : [])).catch(() => [])));
  return new Set(lists.flat().map((f) => f?.src).filter(Boolean));
}

// นับจำนวนครั้งต่อ IP ต่อชั่วโมง (เก็บแค่แฮชของ IP ไม่เก็บ IP จริง)
async function overLimit(env, request) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "?";
  const hour = Math.floor(Date.now() / 3600e3);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.SALT ?? ""}|${ip}|${hour}`));
  const key = [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
  const row = await env.DB.prepare("INSERT INTO rate (key, n, hour) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n")
    .bind(key, hour).first();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM rate WHERE hour < ?").bind(hour - 1).run(); // ล้างของเก่าเป็นระยะ
  return row.n > LIMIT_PER_HOUR;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const allow = ORIGINS.has(origin) ? origin : SITE;
    if (request.method === "OPTIONS") return json(null, 204, allow);
    const { pathname, searchParams } = new URL(request.url);

    try {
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
