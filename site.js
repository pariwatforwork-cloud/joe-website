// ใช้ร่วมกันระหว่างหน้าเว็บ (index.html) และหลังบ้าน (admin.html)

window.el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  // loading ต้องตั้งก่อน src ไม่งั้นรูปเริ่มโหลดทันที (lazy ไม่ทำงาน = โหลดแฟนอาร์ตทุกรูปตอนเปิดเว็บ → GitHub Pages ขึ้น Rate limit)
  if ("loading" in props) e.loading = props.loading;
  Object.assign(e, props);
  e.append(...kids);
  return e;
};

// รูปแบบที่ยอมรับ: ข้อมูลจากฐานข้อมูลต้องผ่านตรงนี้ก่อนขึ้นหน้าเว็บเสมอ
window.RX = {
  video: /^[\w-]{11}$/,
  channel: /^UC[\w-]{22}$/,
  handle: /^@[\w.\-]{3,30}$/,
  list: /^[\w-]{10,64}$/,
  music: /^music\/[\w.\-]+\.(mp3|m4a|ogg|wav)$/i, // ไฟล์เพลงที่อัปโหลดจากหลังบ้าน (music.json)
  fanart: /^(fanart\/[\w.\-]+\.(png|jpe?g|gif|webp)|https:\/\/\S+)$/i,
};
// แนวรูปแฟนอาร์ต (ต้องตรงกับ ART_STYLES ใน api/worker.js) รูปเก่า/รูปจากบอทไม่มีแนว = ไม่ติดป้าย
window.ART_STYLES = { anime: "🌸 อนิเมะ", chibi: "🧸 ชิบิ", realistic: "🖼️ เหมือนจริง", pixel: "👾 พิกเซล", minecraft: "⛏️ มายคราฟ", sketch: "✏️ ลายเส้น", "3d": "🧊 3D", other: "🎨 อื่น ๆ" };
const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = v => (Array.isArray(v) ? v : []);
const safeUrl = v => (/^(https?:\/\/|mailto:)/i.test(str(v)) ? str(v) : "");

window.cleanSite = raw => {
  const d = window.DEFAULT_SITE;
  return {
    announcement: str(raw?.announcement, 300),
    welcomeTitle: str(raw?.welcomeTitle, 80) || d.welcomeTitle,
    welcomeText: str(raw?.welcomeText, 200) || d.welcomeText,
    // เพลงประกอบเว็บ: ID คลิป YouTube (เปิดผ่านเครื่องเล่น YouTube ไม่ได้เก็บไฟล์เพลงเอง) ว่าง = ไม่มีปุ่มเพลง
    music: RX.video.test(raw?.music ?? d.music) ? (raw?.music ?? d.music) : "",
    // แฟนอาร์ต: รูปต้องอยู่ในโฟลเดอร์ fanart/ ของเว็บ หรือเป็นลิงก์ https
    fanartLink: /^https:\/\//i.test(str(raw?.fanartLink)) ? str(raw.fanartLink) : "",
    fanart: arr(raw?.fanart ?? d.fanart)
      .map(f => ({ src: str(f?.src), artist: str(f?.artist, 60), added: str(f?.added, 40), // added = วันที่บอทเอาขึ้น (ใช้ทำป้าย "ใหม่")
        nsfw: f?.nsfw === true, style: Object.hasOwn(ART_STYLES, f?.style ?? "") ? f.style : "" })) // nsfw = เบลอไว้ กดดูต้องยืนยันก่อน
      .filter(f => RX.fanart.test(f.src)).slice(0, 2000),
    channels: (Array.isArray(raw?.channels) ? raw.channels : d.channels)
      .map(c => ({
        name: str(c?.name, 60),
        tagline: str(c?.tagline, 300),
        platform: c?.platform === "tiktok" ? "tiktok" : "youtube", // ไม่ระบุ = YouTube (ช่องเก่าทั้งหมด)
        id: c?.platform !== "tiktok" && RX.channel.test(c?.id) ? c.id : "", // Channel ID มีแค่ YouTube
        handle: RX.handle.test(c?.handle) ? c.handle : "",
        avatar: /^https:\/\//i.test(str(c?.avatar)) ? str(c.avatar) : "",
        contact: str(c?.contact, 120),
        about: str(c?.about, 2000),
        featured: arr(c?.featured).filter(v => RX.video.test(v)).slice(0, 12),
        playlists: arr(c?.playlists).map(p => ({ title: str(p?.title, 80), id: RX.list.test(p?.id) ? p.id : "" })).filter(p => p.id),
        links: arr(c?.links).map(l => ({ label: str(l?.label, 40), url: safeUrl(l?.url) })).filter(l => l.label && l.url),
        schedule: arr(c?.schedule).map(s => ({ day: str(s?.day, 30), time: str(s?.time, 30), what: str(s?.what, 100) })).filter(s => s.day || s.what),
      }))
      .filter(c => c.name && c.handle && (c.id || c.platform === "tiktok")),
  };
};
// แพลตฟอร์มของช่อง: ชื่อ + ไอคอน (icons/*.svg) + ลิงก์หน้าช่อง
window.PLATFORMS = {
  youtube: { name: "YouTube", url: h => "https://www.youtube.com/" + h },
  tiktok: { name: "TikTok", url: h => "https://www.tiktok.com/" + h },
};

// รหัสหลังบ้าน: เก็บแค่ค่าแฮช (PBKDF2) ไม่เก็บรหัสจริง ใช้ได้ทั้งในเบราว์เซอร์และ Node
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
window.hashPass = async (pass, salt = hex(crypto.getRandomValues(new Uint8Array(16)))) => {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: 200000 }, key, 256);
  return { salt, hash: hex(bits) };
};

window.toast = msg => {
  const t = el("div", { className: "toast", textContent: msg, role: "status" });
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
};

// ---- ล็อกอิน Discord (ใช้ทั้งหน้าเว็บและหลังบ้าน) ----
// API ส่ง session กลับมาหลัง # (#login=<token>&to=<หน้าเดิม>) เก็บไว้ในเบราว์เซอร์แล้วลบออกจากแถบที่อยู่ทันที
window.takeLogin = () => {
  const m = location.hash.match(/^#login(-error)?=([^&]*)(?:&to=(.*))?$/);
  if (!m) return null;
  history.replaceState(null, "", location.pathname + location.search + (m[3] ? "#" + decodeURIComponent(m[3]) : ""));
  if (m[1]) return { error: m[2] };
  if (/^[0-9a-f]{64}$/.test(m[2])) localStorage.setItem("ppSession", m[2]);
  return { ok: true };
};
window.sessionToken = () => localStorage.getItem("ppSession");

// ปุ่ม "ดึงเพลย์ลิสต์จากช่อง" (ฟอร์มสมัครช่อง + หลังบ้าน): ต่อท้ายช่องเพลย์ลิสต์ ข้ามอันที่มีอยู่แล้ว คืนจำนวนที่เพิ่ม
window.addYtPlaylists = async (api, channel, box) => {
  const handle = "@" + (channel.match(/@([\w.\-]{3,30})/)?.[1] ?? channel.trim().replace(/^@/, ""));
  const r = await fetch(api + "/yt-playlists?handle=" + encodeURIComponent(handle));
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "ดึงไม่สำเร็จ (" + r.status + ")");
  const add = d.playlists.filter(p => !box.value.includes(p.id)).map(p => `${p.title} | https://www.youtube.com/playlist?list=${p.id}`);
  if (add.length) box.value = [box.value.trim(), ...add].filter(Boolean).join("\n");
  return add.length;
};
