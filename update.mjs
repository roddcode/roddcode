// Keeps the profile current: tonight's Moon, the latest writing
// and the three picks, which come from picks.json.
// No dependencies. A GitHub Action runs it once a day.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.env.PROFILE ?? import.meta.dirname;
const FEED = process.env.FEED ?? "https://www.roddcode.com/feed.xml";
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const TONES = ["#1d172b", "#3a3048", "#70566b", "#b28294", "#f1d6d6"];

// Mean lunar month counted from the new Moon of 6 January 2000, 18:14 UTC.
// It can be off by about half a day, which nobody sees at this size.
const MONTH = 29.530588853;
export const age = (date) => {
  const days = (date - Date.UTC(2000, 0, 6, 18, 14)) / 864e5;
  return ((days % MONTH) + MONTH) % MONTH;
};
export const phase = (days) => {
  const names = [
    "new",
    "a waxing crescent",
    "at first quarter",
    "waxing gibbous",
    "full",
    "waning gibbous",
    "at last quarter",
    "a waning crescent",
  ];
  return names[Math.floor((days / MONTH) * 8 + 0.5) % 8];
};

/** The Moon as Lima sees it: in the south it fills from the left. */
export function moon(days, cells = 30, size = 4) {
  const turn = (days / MONTH) * Math.PI * 2;
  const light = [-Math.sin(turn), -Math.cos(turn)];
  const seas = [
    [-0.26, -0.1, 0.42, 0.24],
    [0.28, 0.06, 0.3, 0.26],
    [0.02, 0.36, 0.22, 0.2],
  ];
  const rows = TONES.map(() => "");
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      const u = ((x + 0.5) / cells) * 2 - 1;
      const v = ((y + 0.5) / cells) * 2 - 1;
      const far = u * u + v * v;
      if (far > 1) continue;
      const day = Math.max(0, u * light[0] + Math.sqrt(1 - far) * light[1]);
      const sea = seas.reduce(
        (sum, [a, b, r, dark]) =>
          sum + dark * Math.exp(-((u - a) ** 2 + (v - b) ** 2) / r ** 2),
        0,
      );
      const step = (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
      const tone = Math.min(4, Math.floor(day ** 0.6 * (1 - sea) * 4.3 + step));
      rows[tone] += `M${x * size} ${y * size}h${size}v${size}h-${size}z`;
    }
  const side = cells * size;
  const paths = rows.map((d, i) => d && `<path fill="${TONES[i]}" d="${d}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges">${paths.join("")}</svg>\n`;
}

/** Replace what sits between two markers, and leave the rest alone. */
export const fill = (text, name, body) => {
  const block = new RegExp(`(<!-- ${name} -->)[\\s\\S]*?(<!-- /${name} -->)`);
  if (!block.test(text)) throw new Error(`README has no ${name} block`);
  return text.replace(block, (_, open, close) => `${open}${body}${close}`);
};
const plain = (text) =>
  text
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/[<>[\]]/g, "")
    .trim();
export const items = (xml, count = 1) => {
  const out = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    try {
      const read = (tag) =>
        plain(body.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))[1]);
      const title = read("title");
      const link = read("link");
      // Only well-formed links to the site itself ever reach the profile.
      // The anchor must end cleanly: no stray parentheses that break markdown.
      if (/^https:\/\/(www\.)?roddcode\.com\/[a-zA-Z0-9/_-]+$/.test(link))
        out.push({ title, link });
    } catch {
      // A malformed item is skipped, not fatal.
    }
    if (out.length >= count) break;
  }
  return out;
};

const picture = (file, width, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="./assets/${file.replace("*", "night")}"><img src="./assets/${file.replace("*", "day")}" width="${width}" alt="${alt}"></picture>`;
/** Three, on purpose: a fourth has to take somebody's place. */
export function cards(picks) {
  if (picks.length !== 3) throw new Error("picks.json holds exactly three");
  for (const p of picks)
    for (const k of ["name", "link", "image", "say", "open"])
      if (typeof p[k] !== "string" || !p[k])
        throw new Error(`picks.json: missing ${k} in ${JSON.stringify(p)}`);
  const card = (p) =>
    `<a href="${p.link}">${picture(`${p.image}-*.webp`, 264, `${p.name}. ${p.say} ${p.open}.`)}</a>`;
  return `\n<p>\n${picks.map(card).join("\n")}\n</p>\n`;
}

if (import.meta.main) {
  const file = join(root, "README.md");
  let text = readFileSync(file, "utf8");
  const days = age(Date.now());
  mkdirSync(join(root, "assets"), { recursive: true });
  writeFileSync(join(root, "assets/moon.svg"), moon(days));
  text = fill(text, "moon", phase(days));
  const picks = JSON.parse(readFileSync(join(root, "picks.json"), "utf8"));
  for (const { image } of picks)
    for (const sky of ["night", "day"])
      if (!existsSync(join(root, `assets/${image}-${sky}.webp`)))
        throw new Error(`Draw ${image} first: node draw.mjs glyphs`);
  text = fill(text, "picks", cards(picks));
  try {
    const response = await fetch(FEED, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(String(response.status));
    const posts = items(await response.text());
    if (posts.length)
      text = fill(
        text,
        "writing",
        posts.map((p) => `[${p.title}](${p.link})`).join(" · "),
      );
  } catch (error) {
    // The site being down is no reason to empty the profile.
    console.warn(`Writing stays as it was: ${error.message}`);
  }
  writeFileSync(file, text);
}
