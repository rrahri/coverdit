// Makes the App Store screenshots: one image per entry in shots.json, at Apple's
// exact sizes for iPhone and iPad. See docs/store-assets.md.
//
//   node tools/store-screenshots/make.mjs
//
// A screen comes from captures/<device>/<id>.png (a capture of the real app). Until
// that file exists, a drawn stand-in marked "Placeholder" is used, so the order and
// the words can be judged first. The hook photo is captures/<device>/hook.jpg or .png.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { placeholder } from "./placeholders.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error(
    "This needs Playwright. Install it once with: npm install -g playwright && npx playwright install chromium",
  );
  process.exit(1);
}

// Apple's required sizes, portrait. Check them in App Store Connect when uploading:
// iPhone 6.9-inch display and iPad 13-inch display.
const DEVICES = {
  iphone: { width: 1320, height: 2868, frame: 0.8, bezel: 22, corner: 130 },
  ipad: { width: 2064, height: 2752, frame: 0.7, bezel: 30, corner: 80 },
};
// The app's own colours (packages/ui/src/theme.ts).
const C = {
  navy: "#1f3359",
  gold: "#d9a441",
  teal: "#3d7a78",
  tealDark: "#24504e",
  cream: "#f1e3c3",
  mist: "#eef2f8",
};

const fonts = join(
  here,
  "../../apps/mobile/node_modules/@expo-google-fonts/libre-franklin",
);
const face = (weight, folder) => {
  const file = join(fonts, folder, `LibreFranklin_${folder}.ttf`);
  return existsSync(file)
    ? `@font-face{font-family:Franklin;font-weight:${weight};src:url("${pathToFileURL(file)}")}`
    : "";
};

const shots = JSON.parse(readFileSync(join(here, "shots.json"), "utf8"));
const find = (device, id, kinds) =>
  kinds
    .map((ext) => join(here, "captures", device, `${id}.${ext}`))
    .find(existsSync);
const esc = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>");

function page(device, d, shot) {
  const u = d.width / 100; // one hundredth of the width, so both sizes share a layout
  const file = find(device, shot.id, ["png", "jpg", "jpeg"]);
  const picture = file ? `<img src="${pathToFileURL(file)}">` : "";
  const words = `<h1>${esc(shot.headline)}</h1><p class="sub">${esc(shot.subline)}</p>`;
  const body =
    shot.kind === "photo"
      ? `<div class="photo">${picture || `<div class="missing">Your photo goes here<small>captures/${device}/hook.jpg</small></div>`}</div>
         <div class="shade"></div><div class="hook">${words}</div>`
      : `<div class="words">${words}</div>
         <div class="phone"><div class="glass">${picture || placeholder(shot.id, C, device === "ipad" ? 1.5 : 2.35)}</div></div>
         ${picture ? "" : `<div class="ribbon">Placeholder</div>`}`;
  return `<!doctype html><meta charset="utf-8"><style>
    ${face(400, "400Regular")}${face(700, "700Bold")}${face(800, "800ExtraBold")}
    *{box-sizing:border-box;margin:0}
    body{width:${d.width}px;height:${d.height}px;overflow:hidden;position:relative;
      font-family:Franklin,Helvetica,Arial,sans-serif;color:#fff;
      background:radial-gradient(120% 80% at 50% 0%,#2b4675 0%,${C.navy} 60%)}
    h1{font-weight:800;font-size:${9.6 * u}px;line-height:1.04;text-transform:uppercase;letter-spacing:${-0.1 * u}px}
    .sub{font-weight:400;font-size:${4.3 * u}px;margin-top:${2.2 * u}px;color:${C.cream}}
    .words{position:absolute;top:${device === "ipad" ? 7 * u : 12 * u}px;left:0;right:0;text-align:center;padding:0 ${6 * u}px}
    ${device === "ipad" ? `h1{font-size:${7 * u}px}.sub{font-size:${3.1 * u}px}` : ""}
    .phone{position:absolute;left:50%;transform:translateX(-50%);width:${d.frame * 100}%;
      top:${device === "ipad" ? 34 * u : 62 * u}px;bottom:${-d.corner}px;background:#0e1626;
      border-radius:${d.corner}px;padding:${d.bezel}px;box-shadow:0 ${3 * u}px ${8 * u}px rgba(0,0,0,.45)}
    .glass{width:100%;height:100%;border-radius:${d.corner - d.bezel}px;overflow:hidden;background:#fff;color:${C.navy}}
    .glass img{width:100%;display:block}
    .ribbon{position:absolute;top:${4 * u}px;right:${-14 * u}px;transform:rotate(35deg);background:${C.gold};color:${C.navy};
      font-weight:800;font-size:${2.6 * u}px;padding:${1.2 * u}px ${18 * u}px;text-transform:uppercase}
    .photo{position:absolute;inset:0;background:linear-gradient(160deg,${C.teal},${C.tealDark} 55%,${C.navy})}
    .photo img{width:100%;height:100%;object-fit:cover}
    .missing{position:absolute;inset:${6 * u}px;top:${70 * u}px;border:${0.5 * u}px dashed rgba(255,255,255,.6);border-radius:${4 * u}px;
      display:flex;flex-direction:column;align-items:center;justify-content:center;font-weight:700;font-size:${5 * u}px;gap:${2 * u}px}
    .missing small{font-weight:400;font-size:${2.8 * u}px;opacity:.8}
    .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,32,58,.78) 0%,rgba(20,32,58,.25) 45%,rgba(20,32,58,0) 70%)}
    .hook{position:absolute;top:${16 * u}px;left:0;right:0;text-align:center;padding:0 ${6 * u}px}
    .hook h1{font-size:${device === "ipad" ? 9 * u : 11.5 * u}px}
  </style>${body}`;
}

// A page loaded from a file may use the fonts and pictures beside it; one handed
// over as text may not.
const scratch = join(here, "out", "page.html");
const show = async (tab, html) => {
  writeFileSync(scratch, html);
  await tab.goto(pathToFileURL(scratch).href, { waitUntil: "load" });
  await tab.evaluate(() => document.fonts.ready);
};

const browser = await chromium.launch();
for (const [device, d] of Object.entries(DEVICES)) {
  const out = join(here, "out", device);
  mkdirSync(out, { recursive: true });
  const tab = await browser.newPage({
    viewport: { width: d.width, height: d.height },
  });
  let n = 0;
  for (const shot of shots) {
    n += 1;
    await show(tab, page(device, d, shot));
    const file = join(out, `${String(n).padStart(2, "0")}-${shot.id}.png`);
    await tab.screenshot({ path: file });
    console.log(`${device} ${n}. ${shot.id} -> ${file}`);
  }
  // All of them side by side, small, to judge the order at a glance.
  const names = shots.map(
    (s, i) => `${String(i + 1).padStart(2, "0")}-${s.id}.png`,
  );
  await tab.setViewportSize({
    width: 300 * names.length + 20 * (names.length + 1),
    height: Math.round((300 * d.height) / d.width) + 40,
  });
  await show(
    tab,
    `<!doctype html><body style="margin:0;padding:20px;display:flex;gap:20px;background:#fff">${names
      .map(
        (name) => `<img width="300" src="${pathToFileURL(join(out, name))}">`,
      )
      .join("")}`,
  );
  await tab.screenshot({ path: join(here, "out", `flow-${device}.png`) });
  await tab.close();
}
await browser.close();
rmSync(scratch, { force: true });
