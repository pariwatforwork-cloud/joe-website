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
  // ล็อกอิน Discord + ส่งแฟนอาร์ต (รันกับเครื่องตัวเองเท่านั้น: ใช้ Discord ปลอมจาก .dev.vars ไม่งั้นรูปทดสอบไปค้างในคิวจริง)
  if (/127\.0\.0\.1|localhost/.test(API)) {
    // Discord ปลอม: code "admin" = แอดมิน (อยู่ใน ADMIN_IDS ของ .dev.vars), code "user" = คนทั่วไป
    const USERS = { admin: { id: "111111111111111111", username: "boss", global_name: "บอส", avatar: null },
      user: { id: "222222222222222222", username: "fan", global_name: null, avatar: "abc" } };
    const mock = require("http").createServer((req, res) => {
      let body = "";
      req.on("data", (c) => body += c).on("end", () => {
        if (req.url === "/oauth2/token") {
          const p = new URLSearchParams(body);
          const ok = p.get("client_secret") === "test-secret" && USERS[p.get("code")];
          res.writeHead(ok ? 200 : 400).end(JSON.stringify(ok ? { access_token: "at-" + p.get("code") } : { error: "invalid_grant" }));
        } else if (req.url === "/users/@me") {
          const u = USERS[(req.headers.authorization ?? "").replace("Bearer at-", "")];
          res.writeHead(u ? 200 : 401).end(JSON.stringify(u ?? {}));
        } else if (req.url === "/@testchan") { // หน้าช่อง YouTube ปลอม
          res.writeHead(200).end(`<meta property="og:title" content="Test Chan"><meta property="og:image" content="https://yt3.googleusercontent.com/abc=s900-c-k">"externalId":"UCaaaaaaaaaaaaaaaaaaaaaa"`);
        } else if (req.url === "/embed/@ttchan") { // หน้า embed ของ TikTok ปลอม: มีแค่ @ttchan
          const state = { source: { data: { "/embed/@ttchan": { userInfo: { uniqueId: "ttchan", nickname: "TT Chan", avatarThumbUrl: "http://127.0.0.1:8791/ttav.png" },
            videoList: [{ id: "7000000000000000001", desc: "คลิปแรก" }, { id: "<bad>" }] } } } };
          res.writeHead(200).end(`<script id="__FRONTITY_CONNECT_STATE__" type="application/json">${JSON.stringify(state)}</script>`);
        } else if (req.url === "/ttav.png") { // รูปโปรไฟล์ TikTok ปลอม (png 1x1)
          res.writeHead(200).end(Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex"));
        } else res.writeHead(404).end();
      });
    }).listen(8791);
    const login = async (code) => {
      const r = await fetch(`${API}/auth/login?return=${encodeURIComponent("http://localhost:8642/#fanart")}`, { redirect: "manual" });
      assert.equal(r.status, 302);
      const go = new URL(r.headers.get("location"));
      assert.equal(go.origin + go.pathname, "https://discord.com/oauth2/authorize");
      const state = go.searchParams.get("state");
      const cb = await fetch(`${API}/auth/callback?code=${code}&state=${state}`, { redirect: "manual" });
      assert.equal(cb.status, 302);
      const back = new URL(cb.headers.get("location"));
      assert.equal(back.origin, "http://localhost:8642");
      // state ใช้ซ้ำไม่ได้
      assert.equal((await fetch(`${API}/auth/callback?code=${code}&state=${state}`, { redirect: "manual" })).status, 400);
      return { hash: back.hash, token: back.hash.match(/^#login=([0-9a-f]{64})/)?.[1] };
    };
    const admin = await login("admin");
    assert.ok(admin.token, "ต้องได้ session token");
    assert.match(admin.hash, /&to=fanart$/); // กลับหน้าเดิมที่ล็อกอิน
    const fan = await login("user");
    const auth = (t) => ({ Authorization: "Bearer " + t });
    const meA = await (await fetch(API + "/auth/me", { headers: auth(admin.token) })).json();
    assert.deepEqual([meA.id, meA.name, meA.admin], ["111111111111111111", "บอส", true]);
    const meF = await (await fetch(API + "/auth/me", { headers: auth(fan.token) })).json();
    assert.deepEqual([meF.name, meF.admin], ["fan", false]);
    assert.match(meF.avatar, /^https:\/\/cdn\.discordapp\.com\/avatars\/222222222222222222\/abc\.png/);
    // ลิงก์กลับไปเว็บอื่น = ไม่รับ, code ปลอม = กลับมาพร้อม error, กดยกเลิก = กลับมาพร้อม cancel
    assert.equal((await fetch(`${API}/auth/login?return=${encodeURIComponent("https://evil.example/")}`, { redirect: "manual" })).status, 400);
    const st = async () => new URL((await fetch(`${API}/auth/login?return=${encodeURIComponent("http://localhost:8642/")}`, { redirect: "manual" })).headers.get("location")).searchParams.get("state");
    assert.match((await fetch(`${API}/auth/callback?code=hacker&state=${await st()}`, { redirect: "manual" })).headers.get("location"), /#login-error=discord/);
    assert.match((await fetch(`${API}/auth/callback?error=access_denied&state=${await st()}`, { redirect: "manual" })).headers.get("location"), /#login-error=cancel/);
    assert.equal((await fetch(API + "/auth/me", { headers: auth("f".repeat(64)) })).status, 401);
    // แอดมินเขียน repo ผ่าน API: คนทั่วไปห้าม, ไฟล์อื่นห้าม, แอดมินผ่าน (ในเครื่องไม่มี GITHUB_TOKEN = 503)
    assert.equal((await fetch(API + "/admin/gh/fanart.json", { headers: auth(fan.token) })).status, 401);
    assert.equal((await fetch(API + "/admin/gh/index.html", { headers: auth(admin.token) })).status, 403);
    assert.equal((await fetch(API + "/admin/gh/fanart.json", { headers: auth(admin.token) })).status, 503);
    // ไฟล์ที่ไม่ใช่รูป/เสียงห้ามเขียนแม้เป็นแอดมิน (กันอัป .html หลอกคนบนโดเมนเรา)
    for (const p of ["fanart/x.html", "fanart/x.png.html", "music/x.js", "fanart/../index.html"])
      assert.equal((await fetch(API + "/admin/gh/" + p, { method: "PUT", body: "{}", headers: auth(admin.token) })).status, 403, p);
    assert.equal((await fetch(API + "/admin/gh/fanart/x.webp", { headers: auth(admin.token) })).status, 503);

    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
    const up = (file, artist = "ทดสอบ", gallery = "fanart.json", origin = O.Origin, token = fan.token, extra = {}) => {
      const fd = new FormData();
      if (file) fd.append("file", new Blob([file]), "a.png");
      fd.append("artist", artist); fd.append("gallery", gallery);
      for (const [k, v] of Object.entries(extra)) fd.append(k, v);
      return fetch(API + "/upload", { method: "POST", body: fd, headers: { Origin: origin, ...(token ? auth(token) : {}) } });
    };
    assert.equal((await up(png, "x", "fanart.json", O.Origin, null)).status, 401); // ไม่ล็อกอิน = ส่งไม่ได้
    assert.equal((await up(png, "x", "fanart.json", "https://evil.example")).status, 403);
    assert.equal((await up(Buffer.from("<svg/>"))).status, 415); // ไม่ใช่รูปจริง
    assert.equal((await up(png, "x", "hack.json")).status, 400); // แกลเลอรีมั่ว
    assert.equal((await up(Buffer.alloc(1500 * 1024))).status, 413);
    let codes = [];
    for (let i = 0; i < 7; i++) codes.push((await up(png, "ทดสอบ", i ? "fanart.json" : "fanart-show.json", O.Origin, fan.token, i ? { style: "hack" } : { style: "chibi", nsfw: "1" })).status); // รูปแรกลง "อวดผลงาน"
    assert.ok(codes.includes(200) && codes.at(-1) === 429, "ส่งเกินชั่วโมงละ 5 ต้องโดนบล็อก: " + codes);
    // หลังบ้าน: ไม่มี token / token ปลอม / คนทั่วไป = เข้าไม่ได้, แอดมิน Discord เห็นว่าใครส่ง
    assert.equal((await fetch(API + "/uploads")).status, 401);
    assert.equal((await fetch(API + "/uploads", { headers: { Authorization: "Bearer nope" } })).status, 401);
    assert.equal((await fetch(API + "/uploads", { headers: auth(fan.token) })).status, 401);
    const q = await (await fetch(API + "/uploads", { headers: auth(admin.token) })).json();
    assert.ok(q.uploads.some((u) => u.user_id === "222222222222222222" && u.user_name === "fan"));
    assert.ok(q.uploads.some((u) => u.gallery === "fanart-show.json" && u.style === "chibi" && u.nsfw === 1)); // แนวรูป + NSFW
    assert.ok(q.uploads.some((u) => u.gallery === "fanart.json" && u.style === "other" && u.nsfw === 0)); // แนวมั่ว = other
    assert.ok(q.uploads.every((u) => u.artist === u.user_name), "ชื่อคนวาดต้องเป็นชื่อบัญชี Discord"); // ส่ง artist มาเองก็ไม่สน
    // สมัครลงช่อง: ต้องล็อกอิน, ช่องต้องมีจริง, ลิงก์ต้อง https, แอดมินเห็นในคิว
    const ap = (fields, token = fan.token) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      return fetch(API + "/apply", { method: "POST", body: fd, headers: { Origin: O.Origin, ...(token ? auth(token) : {}) } });
    };
    assert.equal((await ap({ handle: "@testchan" }, null)).status, 401);
    assert.equal((await ap({ handle: "@nope404" })).status, 404);
    assert.equal((await ap({ handle: "bad handle!" })).status, 400);
    assert.equal((await ap({ handle: "@testchan", avatar: new Blob(["<svg/>"]) })).status, 415);
    const okAp = await ap({ handle: "https://www.youtube.com/@testchan/videos", name: "", tagline: "สวัสดี",
      links: "TikTok | https://tiktok.com/@x\nแย่ | javascript:alert(1)",
      playlists: "เกม | https://www.youtube.com/playlist?list=PLabcdefghij&si=zz\nมั่ว | ???", avatar: new Blob([png]) });
    assert.equal(okAp.status, 200, await okAp.clone().text());
    assert.equal((await fetch(API + "/applications", { headers: auth(fan.token) })).status, 401);
    const apps = (await (await fetch(API + "/applications", { headers: auth(admin.token) })).json()).applications;
    const mineAp = apps.find((a) => a.data.handle === "@testchan");
    assert.deepEqual([mineAp.data.id, mineAp.data.name, mineAp.user_name, mineAp.avatar_mime], ["UCaaaaaaaaaaaaaaaaaaaaaa", "Test Chan", "fan", "image/png"]);
    assert.deepEqual(mineAp.data.links, [{ label: "TikTok", url: "https://tiktok.com/@x" }]);
    assert.deepEqual(mineAp.data.playlists, [{ title: "เกม", id: "PLabcdefghij" }]);
    assert.match(mineAp.data.ytAvatar, /=s240-/);
    assert.equal((await (await fetch(API + "/applications/" + mineAp.id, { headers: auth(admin.token) })).json()).mime, "image/png");
    // ช่อง TikTok: อ่านหน้า embed ของช่อง = ชื่อ + รูปโปรไฟล์ + คลิปล่าสุด, ไม่อัปรูป = เก็บรูปจาก TikTok, ไม่มีเพลย์ลิสต์ / Channel ID
    const tp = await (await fetch(API + "/tiktok?avatar&handle=@ttchan", { headers: { Origin: O.Origin } })).json(); // พรีวิวในฟอร์ม + คลิปในหน้าช่อง
    assert.deepEqual([tp.name, tp.videos, tp.avatar.slice(0, 22)], ["TT Chan", [{ id: "7000000000000000001", desc: "คลิปแรก" }], "data:image/png;base64,"]);
    assert.equal((await fetch(API + "/tiktok?handle=@nope404", { headers: { Origin: O.Origin } })).status, 404);
    assert.equal((await ap({ handle: "https://www.tiktok.com/@nope404" })).status, 404);
    const tt = await ap({ handle: "https://www.tiktok.com/@ttchan?lang=th", playlists: "เกม | PLabcdefghij" });
    assert.equal(tt.status, 200, await tt.clone().text());
    const ttAp = (await (await fetch(API + "/applications", { headers: auth(admin.token) })).json()).applications.find((a) => a.data.handle === "@ttchan");
    assert.deepEqual([ttAp.data.platform, ttAp.data.id, ttAp.data.name, ttAp.data.playlists, ttAp.avatar_mime], ["tiktok", "", "TT Chan", [], "image/png"]);
    assert.equal((await fetch(API + "/applications/" + ttAp.id + "?r=reject", { method: "DELETE", headers: auth(admin.token) })).status, 204);
    assert.equal((await fetch(API + "/applications/" + mineAp.id + "?r=reject", { method: "DELETE", headers: auth(admin.token) })).status, 204);
    const log0 = (await (await fetch(API + "/admin-log?kind=channel", { headers: auth(admin.token) })).json()).log;
    assert.ok(log0.some((x) => x.text === "ไม่ผ่าน: ใบสมัครช่อง Test Chan ของ fan" && x.who === "บอส"), JSON.stringify(log0)); // กดไม่ผ่าน = บันทึก
    assert.ok(log0.some((x) => x.text === "สมัครลงช่อง Test Chan (@" + mineAp.data.handle.slice(1) + ")" && x.who === "fan"));
    // ลงโฆษณาร้าน: ต้องล็อกอิน, ต้องมีรูปจริง + ลิงก์ https, วันละ 2 ครั้ง, แอดมินเห็นในคิว
    const sh = (fields, token = fan.token) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(fields)) fd.append(k, v);
      return fetch(API + "/shop", { method: "POST", body: fd, headers: { Origin: O.Origin, ...(token ? auth(token) : {}) } });
    };
    const shopOk = { name: "ร้านทดสอบ", desc: "ขายของน่ารัก", links: "Facebook | https://facebook.com/x\nแย่ | javascript:alert(1)", image: new Blob([png]) };
    assert.equal((await sh(shopOk, null)).status, 401);
    assert.equal((await sh({ ...shopOk, links: "javascript:alert(1)" })).status, 400);
    assert.equal((await sh({ ...shopOk, links: "ไม่มีลิงก์" })).status, 400);
    assert.equal((await sh({ ...shopOk, image: new Blob(["<svg/>"]) })).status, 415);
    assert.equal((await sh({ ...shopOk, image: "" })).status, 400);
    codes = [];
    for (let i = 0; i < 3; i++) codes.push((await sh(shopOk)).status);
    assert.deepEqual(codes, [200, 200, 429]);
    assert.equal((await fetch(API + "/shop-requests", { headers: auth(fan.token) })).status, 401);
    let shops = (await (await fetch(API + "/shop-requests", { headers: auth(admin.token) })).json()).shops;
    assert.deepEqual(shops[0].data, { name: "ร้านทดสอบ", desc: "ขายของน่ารัก", links: [{ label: "Facebook", url: "https://facebook.com/x" }],
      owner: { name: "fan", avatar: "https://cdn.discordapp.com/avatars/222222222222222222/abc.png?size=64" }, cats: ["other"] });
    assert.equal(shops[0].shop_id, shops[0].id);
    assert.deepEqual((await (await fetch(API + "/shop-requests/" + shops[0].id, { headers: auth(admin.token) })).json()).images.map((i) => i.mime), ["image/png"]);
    // ร้านของฉัน + แก้คำขอที่รอตรวจ (ไม่นับโควตา, ไม่ส่งรูป = ใช้รูปเดิม, ส่งรูปใหม่ = แทนทั้งหมด สูงสุด 5)
    const mine = await (await fetch(API + "/my-shops", { headers: auth(fan.token) })).json();
    assert.equal(mine.pending.length, 2);
    assert.deepEqual(mine.pending.map((p) => p.images), [1, 1]);
    assert.ok(mine.owned.includes(shops[0].id));
    assert.equal(mine.pending[0].data.owner.name, "fan"); // โปรไฟล์คนโพสติดไปกับร้าน
    { // หมวดหมู่: รับเฉพาะที่รู้จัก ไม่ซ้ำ สูงสุด 3
      const fd = new FormData();
      for (const [k, v] of Object.entries({ ...shopOk, edit: shops[0].id })) if (k !== "image") fd.append(k, v);
      for (const c of ["figura", "map", "figura", "hack", "anim", "music"]) fd.append("cat", c);
      assert.equal((await fetch(API + "/shop", { method: "POST", body: fd, headers: { Origin: O.Origin, ...auth(fan.token) } })).status, 200);
      const p = (await (await fetch(API + "/my-shops", { headers: auth(fan.token) })).json()).pending.find((x) => x.shop_id === shops[0].id);
      assert.deepEqual(p.data.cats, ["figura", "map", "anim"]);
      fd.set("kind", "project"); // โปรเจค: ไม่มีหมวดร้าน ไม่ได้เลือกเวอร์ชัน = ไม่มีป้าย
      assert.equal((await fetch(API + "/shop", { method: "POST", body: fd, headers: { Origin: O.Origin, ...auth(fan.token) } })).status, 200);
      const q = (await (await fetch(API + "/my-shops", { headers: auth(fan.token) })).json()).pending.find((x) => x.shop_id === shops[0].id);
      assert.equal(q.data.kind, "project");
      assert.deepEqual(q.data.cats, []);
      fd.delete("cat"); for (const c of ["java", "skin", "bedrock", "java"]) fd.append("cat", c); // โปรเจค: รับแค่ bedrock/java
      assert.equal((await fetch(API + "/shop", { method: "POST", body: fd, headers: { Origin: O.Origin, ...auth(fan.token) } })).status, 200);
      const r = (await (await fetch(API + "/my-shops", { headers: auth(fan.token) })).json()).pending.find((x) => x.shop_id === shops[0].id);
      assert.deepEqual(r.data.cats, ["java", "bedrock"]);
    }
    // ประวัติหลังบ้าน: แอดมินเห็น / แฟนไม่เห็น / ลงร้านถูกบันทึก
    assert.equal((await fetch(API + "/admin-log", { headers: auth(fan.token) })).status, 401);
    const log1 = (await (await fetch(API + "/admin-log?kind=shop", { headers: auth(admin.token) })).json()).log;
    assert.ok(log1.some((x) => x.who === "fan" && /^ลงโฆษณาร้าน ร้านทดสอบ/.test(x.text)), JSON.stringify(log1));
    assert.ok(log1.every((x) => x.kind === "shop"));
    assert.equal((await fetch(API + "/my-shops")).status, 401);
    const editOk = await sh({ ...shopOk, name: "ร้านแก้แล้ว", image: "", edit: shops[0].id });
    assert.equal(editOk.status, 200, await editOk.clone().text());
    const fd5 = { ...shopOk, edit: shops[0].id }; delete fd5.image;
    const sh5 = (n) => { const fd = new FormData(); for (const [k, v] of Object.entries(fd5)) fd.append(k, v); for (let i = 0; i < n; i++) fd.append("image", new Blob([png]));
      return fetch(API + "/shop", { method: "POST", body: fd, headers: { Origin: O.Origin, ...auth(fan.token) } }); };
    assert.equal((await sh5(6)).status, 400);
    assert.equal((await sh5(3)).status, 200);
    assert.equal((await (await fetch(API + "/shop-requests/" + shops[0].id, { headers: auth(admin.token) })).json()).images.length, 3);
    // เจ้าของโหลดรูปคำขอตัวเองได้ (หน้าแก้ไข) คนอื่นไม่ได้
    assert.equal((await (await fetch(API + "/my-shops/" + shops[0].id, { headers: auth(fan.token) })).json()).images.length, 3);
    assert.equal((await fetch(API + "/my-shops/" + shops[0].id, { headers: auth(admin.token) })).status, 404);
    assert.equal((await fetch(API + "/my-shops/" + shops[0].id)).status, 401);
    assert.equal((await sh({ ...shopOk, edit: id() })).status, 403); // ร้านคนอื่น / ไม่มีอยู่จริง
    assert.equal((await sh({ ...shopOk, edit: shops[0].id }, admin.token)).status, 403);
    shops = (await (await fetch(API + "/shop-requests", { headers: auth(admin.token) })).json()).shops;
    assert.equal(shops.length, 2);
    assert.equal(shops.find((x) => x.id === mine.pending[0].id).data.name, "ร้านทดสอบ");
    // อนุมัติแล้ว (ลบคำขอ) เจ้าของยังแก้ร้านได้ = เข้าคิวใหม่ shop_id เดิม, ไม่มีรูปก็ได้
    const liveId = shops[0].id;
    for (const s of shops) assert.equal((await fetch(API + "/shop-requests/" + s.id, { method: "DELETE", headers: auth(admin.token) })).status, 204);
    const relive = await sh({ ...shopOk, image: "", edit: liveId });
    assert.equal(relive.status, 200, await relive.clone().text()); // แก้ร้านเดิมไม่นับโควตาวันละ 2
    {
      const q = (await (await fetch(API + "/shop-requests", { headers: auth(admin.token) })).json()).shops;
      assert.equal(q[0].shop_id, liveId); assert.notEqual(q[0].id, liveId);
      assert.deepEqual((await (await fetch(API + "/shop-requests/" + q[0].id, { headers: auth(admin.token) })).json()).images, []);
      assert.equal((await fetch(API + "/shop-requests/" + q[0].id, { method: "DELETE", headers: auth(admin.token) })).status, 204);
    }
    assert.equal((await fetch(API + "/admin/gh/shops/x.html", { method: "PUT", body: "{}", headers: auth(admin.token) })).status, 403);
    assert.equal((await fetch(API + "/admin/gh/sponsors/x.html", { method: "PUT", body: "{}", headers: auth(admin.token) })).status, 403);
    // ออกจากระบบแล้ว session ใช้ไม่ได้
    assert.equal((await fetch(API + "/auth/logout", { method: "POST", headers: auth(fan.token) })).status, 204);
    assert.equal((await fetch(API + "/auth/me", { headers: auth(fan.token) })).status, 401);
    // ยิงรัวเกินลิมิต = 429 (ล็อกอิน 20 ครั้ง/นาที ต่อ IP)
    const burst = await Promise.all(Array.from({ length: 25 }, () =>
      fetch(`${API}/auth/login?return=${encodeURIComponent("http://localhost:8642/")}`, { redirect: "manual" }).then((r) => r.status)));
    assert.ok(burst.includes(429), "ยิงล็อกอินรัวต้องโดน 429: " + burst);
    assert.equal((await fetch(API + "/likes")).headers.get("x-content-type-options"), "nosniff");
    mock.close();
  }
  console.log("API OK", { src, views: v3 });
})().catch((e) => { console.error(e); process.exit(1); });
