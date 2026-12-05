// ทดสอบตัวกรองข้อมูล: node check-site.js .
const assert = require("assert");
global.window = global; global.document = {};
const dir = process.argv[2];
require(dir + "/data.js"); require(dir + "/site.js");
// ฐานข้อมูลว่าง -> ใช้ข้อมูลเริ่มต้น
assert.equal(cleanSite({}).channels.length, 2);
assert.equal(cleanSite(null).channels.length, 2);
// แฟนอาร์ต: nsfw ต้องเป็น true จริง ๆ, แนวรูปต้องอยู่ในรายการ
const fx = cleanSite({ fanart: [{ src: "fanart/a.png", nsfw: "yes", style: "hack" }, { src: "fanart/b.png", nsfw: true, style: "chibi" }] }).fanart;
assert.deepEqual(fx.map(f => [f.nsfw, f.style]), [[false, ""], [true, "chibi"]]);
// ข้อมูลอันตราย/ผิดรูปแบบถูกกรองทิ้ง
const s = cleanSite({ announcement: "  hi ", channels: [
  { name: "A", handle: "@abc", id: "UC" + "x".repeat(22), avatar: "javascript:alert(1)",
    featured: ["dg2m4Rs0eFs", "bad"], links: [{ label: "x", url: "javascript:alert(1)" }, { label: "ok", url: "https://a.b" }],
    playlists: [{ title: "p", id: "PL1234567890" }, { title: "q", id: "<x>" }], schedule: [{ day: "จ", time: "", what: "" }] },
  { name: "", handle: "@abc", id: "UC" + "x".repeat(22) },
  { name: "B", handle: "nope", id: "UCshort" },
]});
assert.equal(s.announcement, "hi");
assert.equal(s.channels.length, 1);
const c = s.channels[0];
assert.equal(c.avatar, "");
assert.deepEqual(c.featured, ["dg2m4Rs0eFs"]);
assert.deepEqual(c.links, [{ label: "ok", url: "https://a.b" }]);
assert.equal(c.playlists.length, 1);
assert.equal(c.schedule.length, 1);
// ลบทุกช่องได้จริง (ไม่เด้งกลับเป็นค่าเริ่มต้น)
assert.equal(cleanSite({ channels: [] }).channels.length, 0);
// แฟนอาร์ต: รับแค่ไฟล์ในโฟลเดอร์ fanart/ หรือ https ส่วนอื่นทิ้ง
const fa = cleanSite({ fanart: [{ src: "fanart/a-1.png", artist: "x" }, { src: "https://i.imgur.com/a.png" },
  { src: "javascript:alert(1)" }, { src: "../secret.png" }, { src: "fanart/a b.png" }], fanartLink: "javascript:x" });
assert.deepEqual(fa.fanart.map(f => f.src), ["fanart/a-1.png", "https://i.imgur.com/a.png"]);
assert.equal(fa.fanartLink, "");
assert.equal(cleanSite({ music: "javascript:x" }).music, "");
assert.equal(cleanSite({ music: "NuhHd0hOOg8" }).music, "NuhHd0hOOg8");
assert.equal(cleanSite({ music: "" }).music, "");
assert.ok(RX.music.test("music/song-1.mp3") && RX.music.test("music/a.m4a"));
for (const bad of ["../x.mp3", "music/a b.mp3", "https://evil/x.mp3", "music/x.mp3.html", "music/../x.mp3x"]) assert.ok(!RX.music.test(bad), bad);
// รหัสหลังบ้าน: รหัสถูกผ่าน รหัสผิดไม่ผ่าน และเกลือต่างกันได้แฮชต่างกัน
(async () => {
  const p = await hashPass("secret123");
  assert.equal((await hashPass("secret123", p.salt)).hash, p.hash);
  assert.notEqual((await hashPass("secret124", p.salt)).hash, p.hash);
  assert.notEqual((await hashPass("secret123")).hash, p.hash);
  console.log("OK");
})();
