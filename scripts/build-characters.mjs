#!/usr/bin/env node
// Builds the stroke-order pages: one page per character of HSK 2.0 levels 1-6 (chu-han/<char>/)
// and per JLPT kanji N5-N1 (kanji/<char>/), an index per level, the hubs, the credits page and
// sitemap.xml. Plain Node 18+, no packages.
//
//   node scripts/fetch-sources.mjs     # once: the pinned source data, into scripts/.sources/
//   node scripts/build-characters.mjs  # writes the pages into the site
//
// Which characters, and their lessons, come from the app's own course files (scripts/data/
// hsk2.json and jlpt_kanji.json, copied from free-note's Courses/Resources; refresh them with
// --courses <that folder>). Everything else comes from the sources in scripts/sources.json.
// Nothing here is written by hand per character: a fact without a source is left out.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURES } from './data/features.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const SRC = flag('--sources') ?? join(HERE, '.sources');
const DATA = join(HERE, 'data');

// Where the site is served. Every canonical URL, the sitemap and Open Graph use it; links between
// pages are relative, so moving to a custom domain is this line and a rebuild.
const SITE = 'https://congminh090800.github.io/practice-note-site/';

const STORE = {
  hanzi: {
    ios: 'https://apps.apple.com/app/apple-store/id6836213531?pt=129822590&ct=seo-chu-han&mt=8',
    android:
      'https://play.google.com/store/apps/details?id=com.minhle.practicenote&referrer=utm_source%3Dseo%26utm_medium%3Dweb%26utm_campaign%3Dchu-han',
  },
  kanji: {
    ios: 'https://apps.apple.com/app/apple-store/id6836213531?pt=129822590&ct=seo-kanji&mt=8',
    android:
      'https://play.google.com/store/apps/details?id=com.minhle.practicenote&referrer=utm_source%3Dseo%26utm_medium%3Dweb%26utm_campaign%3Dkanji',
  },
};

const WORDS_SHOWN = 12;
/** 2632 → "2.632", as Vietnamese writes numbers. */
const fmt = (n) => n.toLocaleString('vi-VN');
const GENERATED_DIRS = ['chu-han', 'kanji', 'thu-tu-net', 'nguon-du-lieu'];

// MARK: Refreshing the course files

const coursesFrom = flag('--courses');
if (coursesFrom) {
  for (const f of ['hsk2.json', 'jlpt_kanji.json', 'HSK-LICENCE.txt', 'JLPT-LICENCE.txt', 'EDRDG-LICENCE.txt']) {
    copyFileSync(join(coursesFrom, f), join(DATA, f));
  }
}

// MARK: Reading the sources

const need = (path) => {
  if (!existsSync(path)) {
    console.error(`missing ${path}: run node scripts/fetch-sources.mjs first`);
    process.exit(1);
  }
  return path;
};
const readText = (path) => readFileSync(need(path), 'utf8');
const readJSON = (path) => JSON.parse(readText(path));
const fromCode = (u) => String.fromCodePoint(parseInt(u.replace(/^U\+/, '').replace(/<.*$/, ''), 16));

/** Unihan fields we use, by character: { kVietnamese: '…', kTraditionalVariant: '…', … }. */
function readUnihan() {
  const wanted = new Set(['kVietnamese', 'kMandarin', 'kTraditionalVariant', 'kTotalStrokes']);
  const out = new Map();
  for (const file of ['Unihan_Readings.txt', 'Unihan_Variants.txt', 'Unihan_IRGSources.txt']) {
    for (const line of readText(join(SRC, 'unihan', file)).split('\n')) {
      if (!line.startsWith('U+')) continue;
      const [code, field, value] = line.split('\t');
      if (!wanted.has(field)) continue;
      const c = fromCode(code);
      if (!out.has(c)) out.set(c, {});
      out.get(c)[field] = value;
    }
  }
  return out;
}

function readMakeMeAHanzi() {
  const graphics = new Map();
  for (const line of readText(join(SRC, 'graphics.txt')).split('\n')) {
    if (line) {
      const o = JSON.parse(line);
      graphics.set(o.character, o);
    }
  }
  const dictionary = new Map();
  for (const line of readText(join(SRC, 'dictionary.txt')).split('\n')) {
    if (line) {
      const o = JSON.parse(line);
      dictionary.set(o.character, o);
    }
  }
  return { graphics, dictionary };
}

function readKanjidic() {
  const dir = join(SRC, 'kanjidic2');
  const file = need(join(dir, 'kanjidic2-en-3.6.2.json'));
  const out = new Map();
  for (const c of JSON.parse(readFileSync(file, 'utf8')).characters) {
    const readings = (c.readingMeaning?.groups ?? []).flatMap((g) => g.readings);
    const of = (type) => readings.filter((r) => r.type === type).map((r) => r.value);
    out.set(c.literal, {
      on: of('ja_on'),
      // まな.ぶ: the part after the dot is okurigana, written まな(ぶ) here.
      kun: of('ja_kun').map((k) => k.replace(/\.(.+)$/, '($1)')),
      vietnam: of('vietnam'),
      strokes: c.misc.strokeCounts[0],
      grade: c.misc.grade,
      radical: c.radicals.find((r) => r.type === 'classical')?.value ?? null,
    });
  }
  return out;
}

/** A kanji's strokes from KanjiVG: path data in stroke order, and where each number is printed. */
function readKanjiVG(c) {
  const file = join(SRC, 'kanjivg', 'kanji', `${c.codePointAt(0).toString(16).padStart(5, '0')}.svg`);
  if (!existsSync(file)) return null;
  const svg = readFileSync(file, 'utf8');
  const strokes = [...svg.matchAll(/<path id="kvg:[0-9a-f]+-s(\d+)"[^>]*\sd="([^"]+)"/g)]
    .map((m) => ({ n: +m[1], d: m[2] }))
    .sort((a, b) => a.n - b.n)
    .map((s) => s.d);
  const numbers = [...svg.matchAll(/<text transform="matrix\(1 0 0 1 ([\d.]+) ([\d.]+)\)">(\d+)<\/text>/g)]
    .sort((a, b) => +a[3] - +b[3])
    .map((m) => [+m[1], +m[2]]);
  return { strokes, numbers };
}

/** Kana readings of JMdict's common words, by written form: the first reading that applies to it. */
function readJMdict() {
  const out = new Map();
  const { words } = readJSON(join(SRC, 'jmdict', 'jmdict-eng-common-3.6.2.json'));
  for (const w of words) {
    for (const k of w.kanji) {
      if (out.has(k.text)) continue;
      const kana =
        w.kana.find((r) => r.common && (r.appliesToKanji.includes('*') || r.appliesToKanji.includes(k.text))) ??
        w.kana.find((r) => r.appliesToKanji.includes('*') || r.appliesToKanji.includes(k.text));
      if (kana) out.set(k.text, kana.text);
    }
  }
  return out;
}

/** The app's lessons: [{ level: 1, lessons: [{ number, chars, words }] }], in teaching order. */
function readCourse(file) {
  const { levels } = readJSON(join(DATA, file));
  return levels.map((l) => ({
    level: +l.level.split('_').pop(),
    lessons: l.lessons.map((x, i) => ({ number: i + 1, chars: [...x.c], words: x.w })),
  }));
}

// MARK: Facts

const unihan = readUnihan();
const kanjidic = readKanjidic();

/** Traditional forms of a simplified character, without itself. */
const traditional = (c) =>
  (unihan.get(c)?.kTraditionalVariant ?? '')
    .split(' ')
    .filter(Boolean)
    .map(fromCode)
    .filter((t) => t !== c);

const lower = (s) => s.toLocaleLowerCase('vi');

/**
 * Sino-Vietnamese readings of one character form. KANJIDIC2's "vietnam" readings come first,
 * Unihan's kVietnamese second. Both put Nôm readings beside the Hán Việt ones, in no telling
 * order, and nothing marks which is which: a list of one or two from KANJIDIC2 is shown as Hán
 * Việt, anything longer (or more than one from Unihan) is shown as "Hán Việt, Nôm" and kept out of
 * titles. Picking one by hand per character is what this script must not do.
 */
function vietnameseOf(c) {
  const kd = kanjidic.get(c)?.vietnam ?? [];
  if (kd.length) {
    const readings = [...new Set(kd.map(lower))];
    return { readings, mixed: readings.length > 2 };
  }
  const u = unihan.get(c)?.kVietnamese;
  if (u) {
    const readings = u.split(' ');
    return { readings, mixed: readings.length > 1 };
  }
  return null;
}

/** The readings a page shows: the character's own, else those of its traditional forms. */
function hanViet(c) {
  const own = vietnameseOf(c);
  if (own) return { ...own, via: [] };
  const via = traditional(c)
    .map((t) => ({ t, v: vietnameseOf(t) }))
    .filter((x) => x.v);
  if (!via.length) return null;
  return {
    readings: [...new Set(via.flatMap((x) => x.v.readings))],
    mixed: via.some((x) => x.v.mixed),
    via: via.map((x) => x.t),
  };
}

// Radicals written in their combining forms, and the Kangxi radical each stands for. A fact of
// the script, needed to name them: the forms themselves have no readings in the sources.
const RADICAL_FORMS = {
  亻: '人', 氵: '水', 扌: '手', 忄: '心', 艹: '艸', 讠: '言', 钅: '金', 饣: '食', 纟: '糸', 礻: '示',
  衤: '衣', 犭: '犬', 刂: '刀', 灬: '火', 罒: '网', '⺮': '竹', 辶: '辵', 攵: '攴', 爫: '爪', 牜: '牛',
  '⺌': '小', '⺍': '小', '⺊': '卜', 彐: '彐', 冖: '冖', 㓁: '网', 覀: '襾', 歺: '歹', 尣: '尢', 兀: '儿',
  '⺈': '刀', 龶: '生', 糹: '糸', 訁: '言', 釒: '金', 飠: '食', 𧾷: '足', 𠂉: '人',
};

// Kangxi radicals whose usual name is not KANJIDIC2's first reading for them, or that it lacks.
const RADICAL_NAMES = { 山: 'Sơn', 生: 'Sinh', 巛: 'Xuyên', 戶: 'Hộ', 户: 'Hộ', 靑: 'Thanh', 青: 'Thanh', 黃: 'Hoàng', 黄: 'Hoàng', 黑: 'Hắc' };

/** "Tử" for 子: the radical's name, KANJIDIC2's first Hán Việt reading for it. */
function radicalName(r) {
  const base = RADICAL_FORMS[r] ?? r;
  if (RADICAL_NAMES[base]) return RADICAL_NAMES[base];
  const kd = kanjidic.get(base)?.vietnam ?? [];
  const v = kd.length ? { readings: kd.map(lower) } : hanViet(base);
  if (!v || (!kd.length && v.mixed)) return null;
  const name = v.readings[0];
  return name.charAt(0).toLocaleUpperCase('vi') + name.slice(1);
}

/** The Kangxi radical numbered n (1-214), as an ordinary character: 39 → 子. */
const kangxi = (n) => String.fromCodePoint(0x2f00 + n - 1).normalize('NFKC');

// MARK: HTML helpers

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const url = (path) => SITE + encodeURI(path);
const zh = (s) => `<span lang="zh-Hans">${esc(s)}</span>`;
const ja = (s) => `<span lang="ja">${esc(s)}</span>`;
const join_ = (xs, sep = ', ') => xs.join(sep);

// Sharing cards (og:image): one per page that has its own, drawn later by scripts/render-cards.mjs
// from these specs. `file` is the PNG's path in the site.
const cards = [];
const CARD = { width: 1200, height: 630 };
function card(file, alt, spec) {
  cards.push({ file, spec });
  return { file, alt };
}
/** A character's card file: assets/og/chu-han/u5b66.png for 学. */
const cardFile = (section, c) => `assets/og/${section}/u${c.codePointAt(0).toString(16)}.png`;

const APP_STORE_ID = '6836213531';
const LD = (o) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o }).replace(/</g, '\\u003c')}</script>`;

/**
 * Everything in <head> after charset and viewport: title, description, canonical, Open Graph and
 * Twitter cards, icons, the Smart App Banner and JSON-LD. `base` is how the page reaches the site
 * root: '../' per level, or SITE itself for a page served at any address (404.html).
 */
function head({ title, description, canonical, type = 'website', image, base, ld = [], robots, appBanner = true }) {
  const img = url(image.file);
  return `<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${robots ? `<meta name="robots" content="${robots}">\n` : ''}${canonical ? `<link rel="canonical" href="${esc(canonical)}">\n` : ''}<meta name="theme-color" content="#F4EDDD">
<link rel="icon" type="image/png" sizes="32x32" href="${base}assets/icons/icon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="${base}assets/icons/icon-192.png">
<link rel="apple-touch-icon" href="${base}assets/icons/apple-touch-icon.png">
<link rel="manifest" href="${base}manifest.webmanifest">
${appBanner ? `<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}">\n` : ''}<meta property="og:type" content="${type}"><meta property="og:site_name" content="Practice Note"><meta property="og:locale" content="vi_VN">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">${
    canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ''
  }
<meta property="og:image" content="${esc(img)}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="${CARD.width}"><meta property="og:image:height" content="${CARD.height}"><meta property="og:image:alt" content="${esc(image.alt)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(img)}"><meta name="twitter:image:alt" content="${esc(image.alt)}">
${ld.map(LD).join('\n')}`;
}

function page({ path, depth, title, description, body, crumbs, image, lang = 'vi', type = 'website' }) {
  const up = '../'.repeat(depth);
  const canonical = url(path);
  const ld = crumbs
    ? [
        {
          '@type': 'BreadcrumbList',
          itemListElement: crumbs.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url(p) })),
        },
      ]
    : [];
  const nav = crumbs
    ? `<nav class="crumbs" aria-label="Đường dẫn">${crumbs
        .map(([name, p], i) =>
          i === crumbs.length - 1 ? `<span>${esc(name)}</span>` : `<a href="${up}${encodeURI(p)}">${esc(name)}</a>`,
        )
        .join(' › ')}</nav>`
    : '';
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${head({ title, description, canonical, type, image, base: up, ld })}
<link rel="stylesheet" href="${up}assets/chars.css">
</head><body><main>
${nav}
${body}
<footer><a href="${up}index.html">Practice Note</a> · <a href="${up}tinh-nang/">Tính năng của app</a> · <a href="${up}thu-tu-net/">Thứ tự nét chữ Hán và kanji</a> · <a href="${up}nguon-du-lieu/">Nguồn dữ liệu và giấy phép</a> · © 2026 Minh Le</footer>
</main></body></html>
`;
}

// MARK: Stroke drawings

// Make Me a Hanzi draws in a 1024 box with y going up from a baseline at 900.
const HANZI_FLIP = 'scale(1,-1) translate(0,-900)';
const GRID_HANZI =
  '<g class="grid" fill="none" stroke="#D8D0C2" stroke-width="6" stroke-dasharray="20 16"><rect x="8" y="8" width="1008" height="1008"/><path d="M512 8V1016M8 512H1016M8 8L1016 1016M1016 8L8 1016"/></g>';
const GRID_KANJI =
  '<g class="grid" fill="none" stroke="#D8D0C2" stroke-width=".6" stroke-dasharray="2.2 1.7"><rect x="1" y="1" width="107" height="107"/><path d="M54.5 1V108M1 54.5H108M1 1L108 108M108 1L1 108"/></g>';

/** The SVG parts of a character page: hidden stroke definitions, the numbered drawing, the steps. */
function drawing(kind, strokes, numbers, label) {
  const hanzi = kind === 'hanzi';
  const box = hanzi ? '0 0 1024 1024' : '0 0 109 109';
  const grid = `<use href="#grid"/>`;
  const wrap = (inner) => (hanzi ? `<g transform="${HANZI_FLIP}">${inner}</g>` : inner);
  const defs = `<svg class="defs" width="0" height="0" aria-hidden="true"><defs>${
    hanzi ? GRID_HANZI.replace('<g ', '<g id="grid" ') : GRID_KANJI.replace('<g ', '<g id="grid" ')
  }${strokes.map((d, i) => `<path id="s${i + 1}" d="${d}"/>`).join('')}</defs></svg>`;
  const all = strokes.map((_, i) => `<use href="#s${i + 1}"/>`).join('');
  const r = hanzi ? 34 : 4.2;
  const font = hanzi ? 44 : 5.6;
  const placed = [];
  for (const [x0, y0] of numbers) {
    let [x, y] = [x0, y0];
    for (let tries = 0; tries < 8 && placed.some(([px, py]) => Math.hypot(px - x, py - y) < r * 2.1); tries++) {
      x += r * 1.4;
      y += r * 0.6;
    }
    placed.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }
  const marks = placed
    .map(
      ([x, y], i) =>
        `<circle cx="${x}" cy="${y}" r="${r}"/><text x="${x}" y="${y}" font-size="${font}">${i + 1}</text>`,
    )
    .join('');
  const numbered = `<svg class="numbered ${kind}" viewBox="${box}" role="img" aria-label="${esc(
    `${label}: ${strokes.length} nét, có đánh số`,
  )}">${grid}${wrap(`<g class="d">${all}</g>`)}<g class="num">${marks}</g></svg>`;
  const steps = strokes
    .map((_, k) => {
      const uses = strokes
        .map((__, i) => `<use href="#s${i + 1}" class="${i < k ? 'd' : i === k ? 'c' : 'f'}"/>`)
        .join('');
      return `<li><svg class="${kind}" viewBox="${box}" role="img" aria-label="Nét ${k + 1}">${grid}${wrap(
        uses,
      )}</svg><span>${k + 1}</span></li>`;
    })
    .join('');
  const anim = `<svg class="anim ${kind}" viewBox="${box}" role="img" aria-label="${esc(
    `Hình động thứ tự nét ${label}`,
  )}">${grid}${wrap(`<g class="d">${all}</g>`)}</svg>`;
  return { defs, numbered, steps: `<ol class="steps">${steps}</ol>`, anim };
}

// MARK: Shared parts of a character page

/** The call to action: `subject` is what is on the worksheets, `where` the sentence saying where. */
function cta(kind, subject, where, heading = 'Luyện viết chữ này trong Practice Note') {
  const store = STORE[kind];
  return `<section class="cta">
<h2>${heading}</h2>
<p>Practice Note là vở luyện viết tay cho iPad, iPhone và Android. ${subject} có sẵn trên giấy tập tô, nét đỏ chỉ thứ tự nét để bạn tô theo bằng bút hoặc ngón tay. Trong app, chạm +, Tạo giấy tập viết, rồi Chọn bài theo giáo trình. ${where}</p>
<p class="stores"><a class="btn" href="${esc(store.ios)}">Tải trên App Store</a> <a class="btn alt" href="${esc(
    store.android,
  )}">Tải trên Google Play</a></p>
</section>`;
}

function neighbours(prev, next, levelLink, levelName) {
  const link = (c, rel, text) => (c ? `<a href="../${encodeURI(c)}/" rel="${rel}">${text}</a>` : '<span></span>');
  return `<nav class="pager">${link(prev, 'prev', `← ${esc(prev ?? '')}`)}<a href="${levelLink}">Tất cả chữ ${esc(
    levelName,
  )}</a>${link(next, 'next', `${esc(next ?? '')} →`)}</nav>`;
}

const ANIM_SCRIPT = (depth) => `<script src="${'../'.repeat(depth)}assets/strokes.js" defer></script>`;

// MARK: Chinese

function buildHanzi() {
  const { graphics, dictionary } = readMakeMeAHanzi();
  const course = readCourse('hsk2.json');
  const vocab = readJSON(join(SRC, 'complete.json'));

  // HSK 2.0 words, with their lowest level and pinyin.
  const words = [];
  for (const e of vocab) {
    const levels = e.level.filter((l) => /^old-[1-6]$/.test(l)).map((l) => +l.slice(4));
    if (!levels.length) continue;
    words.push({
      word: e.simplified,
      level: Math.min(...levels),
      pinyin: e.forms[0]?.transcriptions?.pinyin ?? '',
      frequency: e.frequency ?? 1e9,
    });
  }

  const order = course.flatMap((l) => l.lessons.flatMap((x) => x.chars.map((c) => ({ c, level: l.level, lesson: x }))));
  const pages = [];
  const problems = [];
  for (const [i, { c, level, lesson }] of order.entries()) {
    const g = graphics.get(c);
    if (!g) {
      problems.push(`${c}: no Make Me a Hanzi strokes`);
      continue;
    }
    const d = dictionary.get(c) ?? {};
    const pinyin = d.pinyin?.length ? d.pinyin : (unihan.get(c)?.kMandarin ?? '').split(' ').filter(Boolean);
    const unihanStrokes = +(unihan.get(c)?.kTotalStrokes ?? '0').split(' ')[0];
    if (unihanStrokes && unihanStrokes !== g.strokes.length) {
      problems.push(`${c}: ${g.strokes.length} strokes drawn, Unihan counts ${unihanStrokes}`);
    }
    const mine = words
      .filter((w) => w.word !== c && w.word.includes(c))
      .sort((a, b) => a.level - b.level || a.frequency - b.frequency)
      .slice(0, WORDS_SHOWN);
    pages.push({
      c,
      level,
      lesson,
      index: i,
      pinyin,
      strokes: g.strokes,
      medians: g.medians,
      radical: d.radical ?? null,
      decomposition: d.decomposition ?? null,
      traditional: traditional(c),
      hv: hanViet(c),
      words: mine,
    });
  }
  return { pages, course, problems };
}

function hvRow(hv, note) {
  if (hv.mixed) {
    return ['Âm Hán Việt, Nôm', `${esc(hvText(hv))}${note} <span class="note">(nguồn ghi chung âm Hán Việt và âm Nôm)</span>`];
  }
  return ['Âm Hán Việt', `${esc(hvText(hv))}${note}`];
}

/** The reading for a title or a tile: only when it is a plain Hán Việt reading. */
const hvMain = (hv) => (hv && !hv.mixed ? hv.readings.join(', ') : null);

function hvText(hv) {
  if (!hv) return null;
  return hv.readings.join(', ');
}

function hanziPage(p, prev, next, kanjiSet) {
  const c = p.c;
  const place = `HSK ${p.level} · Bài ${p.lesson.number}`;
  const label = `chữ ${c}`;
  const numbers = p.medians.map((m) => [m[0][0], 900 - m[0][1]]);
  const art = drawing('hanzi', p.strokes, numbers, label);
  const n = p.strokes.length;
  const hv = hvText(p.hv);
  const main = hvMain(p.hv);
  const py = p.pinyin.join(', ');
  const rows = [];
  if (hv) {
    const note = p.hv.via.length ? ` <span class="note">(theo chữ phồn thể ${zh(p.hv.via.join(', '))})</span>` : '';
    rows.push(hvRow(p.hv, note));
  }
  if (py) rows.push(['Pinyin', esc(py)]);
  rows.push(['Số nét', String(n)]);
  if (p.radical) {
    const name = radicalName(p.radical);
    rows.push(['Bộ thủ', `${zh(p.radical)}${name ? ` (bộ ${esc(name)})` : ''}`]);
  }
  if (p.traditional.length) rows.push(['Chữ phồn thể', zh(p.traditional.join(', '))]);
  if (p.decomposition && /[^⿰-⿻？]/.test(p.decomposition)) {
    const parts = [...p.decomposition].filter((x) => !/[⿰-⿻？]/.test(x));
    if (parts.length > 1) rows.push(['Thành phần', zh(parts.join(' + '))]);
  }
  rows.push(['Cấp độ', `<a href="../hsk-${p.level}/">HSK ${p.level}</a>`]);
  rows.push(['Trong Practice Note', esc(place)]);

  const lessonMates = p.lesson.chars
    .filter((x) => x !== c)
    .map((x) => `<a href="../${encodeURI(x)}/">${zh(x)}</a>`)
    .join(' ');
  const wordRows = p.words
    .map((w) => `<tr><td class="w">${zh(w.word)}</td><td>${esc(w.pinyin)}</td><td>HSK ${w.level}</td></tr>`)
    .join('');
  const cross = kanjiSet.has(c)
    ? `<p>Chữ ${zh(c)} cũng là kanji trong tiếng Nhật: <a href="../../kanji/${encodeURI(c)}/">cách viết kanji ${ja(
        c,
      )}</a> (theo cách viết của Nhật, có thể khác đôi chút).</p>`
    : '';
  const firstWords = p.words.slice(0, 3).map((w) => w.word);
  const title = `Cách viết chữ ${c}${py ? ` (${p.pinyin[0]}` : ''}${main ? `${py ? ', ' : ' ('}${main})` : py ? ')' : ''} – thứ tự nét, ${n} nét | HSK ${p.level}`;
  const description = `Thứ tự nét chữ Hán ${c}: ${n} nét, từng bước có đánh số và hình động.${
    main ? ` Âm Hán Việt ${main}` : ''
  }${py ? `${main ? ',' : ''} pinyin ${py}` : ''}${p.radical ? `, bộ ${p.radical}` : ''}. HSK ${p.level}${
    firstWords.length ? `, từ ví dụ: ${firstWords.join(', ')}` : ''
  }.`;

  const body = `${art.defs}
<header class="char-head">
<h1>Cách viết chữ ${zh(c)} <small>thứ tự nét</small></h1>
<p class="lede">Chữ Hán ${zh(c)}${py ? ` (${esc(py)})` : ''} có ${n} nét. Xem hình động, rồi tập theo từng bước bên dưới.</p>
</header>
<div class="hero">
<figure class="anim-box">${art.anim}<button type="button" class="replay" hidden>Xem lại</button></figure>
<dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
</div>
<script type="application/json" id="medians">${JSON.stringify(p.medians)}</script>
<section>
<h2>Thứ tự nét chữ ${zh(c)}: ${n} bước</h2>
<p>Nét đỏ là nét viết ở bước đó; nét đen đã viết xong, nét nhạt là các nét còn lại.</p>
${art.steps}
</section>
<section>
<h2>Các nét đánh số</h2>
<figure class="numbered-box">${art.numbered}<figcaption>Số đặt ở chỗ bắt đầu mỗi nét.</figcaption></figure>
</section>
${
  p.words.length
    ? `<section>
<h2>Từ có chữ ${zh(c)} trong HSK</h2>
<table class="words"><thead><tr><th>Từ</th><th>Pinyin</th><th>Cấp</th></tr></thead><tbody>${wordRows}</tbody></table>
</section>`
    : ''
}
<section>
<h2>Học cùng bài</h2>
<p>Trong giáo trình HSK của Practice Note, ${zh(c)} nằm ở ${esc(place)}${
    lessonMates ? `, cùng các chữ ${lessonMates}` : ''
  }.</p>
${cross}
</section>
${cta('hanzi', `Chữ ${zh(c)}`, `Chữ này ở <strong>${esc(place)}</strong>.`)}
${neighbours(prev, next, `../hsk-${p.level}/`, `HSK ${p.level}`)}
<p class="credit">Nét chữ: <a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a> (từ phông Arphic, Arphic Public License). Âm đọc: Unihan (Unicode), KANJIDIC2 (EDRDG, CC BY-SA 4.0). Danh sách HSK: Complete HSK Vocabulary (MIT). <a href="../../nguon-du-lieu/">Chi tiết</a>.</p>
${ANIM_SCRIPT(2)}`;
  const path = `chu-han/${c}/`;
  const image = card(cardFile('chu-han', c), `Thứ tự nét chữ Hán ${c}: ${n} nét, có đánh số · HSK ${p.level}`, {
    panel: { art: art.defs + art.numbered },
    kicker: `Cách viết chữ Hán · HSK ${p.level}`,
    title: `Chữ <span class="big" lang="zh-Hans">${esc(c)}</span>`,
    sub: [p.pinyin.slice(0, 2).join(', '), main ? `Hán Việt: ${p.hv.readings.slice(0, 2).join(', ')}` : null]
      .filter(Boolean)
      .map(esc)
      .join(' · '),
    chips: [[`${n} nét`, true], [`HSK ${p.level} · Bài ${p.lesson.number}`], ['Có hình động']],
  });
  return {
    path,
    html: page({
      path,
      depth: 2,
      title,
      description,
      body,
      image,
      type: 'article',
      crumbs: [
        ['Practice Note', ''],
        ['Thứ tự nét', 'thu-tu-net/'],
        [`HSK ${p.level}`, `chu-han/hsk-${p.level}/`],
        [c, path],
      ],
    }),
  };
}

// MARK: Japanese

function buildKanji() {
  const course = readCourse('jlpt_kanji.json');
  const readings = readJMdict();
  const allWords = [];
  for (const l of course) for (const x of l.lessons) for (const w of x.words) allWords.push({ word: w, level: l.level });
  const seen = new Set();
  const lessonWords = allWords.filter((w) => !seen.has(w.word) && seen.add(w.word));

  const order = course.flatMap((l) => l.lessons.flatMap((x) => x.chars.map((c) => ({ c, level: l.level, lesson: x }))));
  const pages = [];
  const problems = [];
  for (const [i, { c, level, lesson }] of order.entries()) {
    const kvg = readKanjiVG(c);
    const kd = kanjidic.get(c);
    if (!kvg || !kd) {
      problems.push(`${c}: ${kvg ? '' : 'no KanjiVG '}${kd ? '' : 'no KANJIDIC2'}`);
      continue;
    }
    if (kd.strokes !== kvg.strokes.length) problems.push(`${c}: KanjiVG ${kvg.strokes.length} strokes, KANJIDIC2 ${kd.strokes}`);
    const mine = lessonWords
      .filter((w) => w.word !== c && w.word.includes(c))
      .slice(0, WORDS_SHOWN)
      .map((w) => ({ ...w, kana: readings.get(w.word) ?? null }));
    pages.push({ c, level, lesson, index: i, kvg, kd, hv: hanViet(c), words: mine });
  }
  return { pages, course, problems };
}

function kanjiPage(p, prev, next, hanziSet) {
  const c = p.c;
  const place = `JLPT N${p.level} · Bài ${p.lesson.number}`;
  const art = drawing('kanji', p.kvg.strokes, p.kvg.numbers, `kanji ${c}`);
  const n = p.kvg.strokes.length;
  const hv = hvText(p.hv);
  const main = hvMain(p.hv);
  const rows = [];
  if (hv) {
    const note = p.hv.via.length ? ` <span class="note">(theo chữ ${ja(p.hv.via.join(', '))})</span>` : '';
    rows.push(hvRow(p.hv, note));
  }
  if (p.kd.on.length) rows.push(['Âm On', ja(p.kd.on.join('、'))]);
  if (p.kd.kun.length) rows.push(['Âm Kun', ja(p.kd.kun.join('、'))]);
  rows.push(['Số nét', String(n)]);
  if (p.kd.radical) {
    const r = kangxi(p.kd.radical);
    const name = radicalName(r);
    rows.push(['Bộ thủ', `${ja(r)}${name ? ` (bộ ${esc(name)})` : ''}, bộ số ${p.kd.radical}`]);
  }
  rows.push(['Cấp độ', `<a href="../n${p.level}/">JLPT N${p.level}</a>`]);
  if (p.kd.grade && p.kd.grade <= 6) rows.push(['Lớp học ở Nhật', `Lớp ${p.kd.grade} tiểu học`]);
  else if (p.kd.grade === 8) rows.push(['Lớp học ở Nhật', 'Trung học (Jōyō)']);
  rows.push(['Trong Practice Note', esc(place)]);

  const lessonMates = p.lesson.chars
    .filter((x) => x !== c)
    .map((x) => `<a href="../${encodeURI(x)}/">${ja(x)}</a>`)
    .join(' ');
  const wordRows = p.words
    .map((w) => `<tr><td class="w">${ja(w.word)}</td><td>${w.kana ? ja(w.kana) : ''}</td><td>N${w.level}</td></tr>`)
    .join('');
  const cross = hanziSet.has(c)
    ? `<p>Chữ ${ja(c)} cũng có trong HSK tiếng Trung: <a href="../../chu-han/${encodeURI(c)}/">cách viết chữ Hán ${zh(
        c,
      )}</a> (theo cách viết của Trung Quốc, có thể khác đôi chút).</p>`
    : '';
  const on = p.kd.on[0];
  const kun = p.kd.kun[0];
  const readingsShort = [on, kun].filter(Boolean).join(', ');
  const title = `Cách viết kanji ${c}${main ? ` (${main})` : ''} – thứ tự nét, ${n} nét | JLPT N${p.level}`;
  const firstWords = p.words.slice(0, 3).map((w) => w.word);
  const description = `Thứ tự nét kanji ${c}: ${n} nét, từng bước có đánh số và hình động.${
    main ? ` Âm Hán Việt ${main}` : ''
  }${readingsShort ? `${main ? ',' : ''} cách đọc ${readingsShort}` : ''}. JLPT N${p.level}${
    firstWords.length ? `, từ ví dụ: ${firstWords.join(', ')}` : ''
  }.`;

  const body = `${art.defs}
<header class="char-head">
<h1>Cách viết kanji ${ja(c)} <small>thứ tự nét</small></h1>
<p class="lede">Kanji ${ja(c)}${readingsShort ? ` (${ja(readingsShort)})` : ''} có ${n} nét. Xem hình động, rồi tập theo từng bước bên dưới.</p>
</header>
<div class="hero">
<figure class="anim-box">${art.anim}<button type="button" class="replay" hidden>Xem lại</button></figure>
<dl class="facts">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
</div>
<section>
<h2>Thứ tự nét kanji ${ja(c)}: ${n} bước</h2>
<p>Nét đỏ là nét viết ở bước đó; nét đen đã viết xong, nét nhạt là các nét còn lại.</p>
${art.steps}
</section>
<section>
<h2>Các nét đánh số</h2>
<figure class="numbered-box">${art.numbered}<figcaption>Số đặt cạnh chỗ bắt đầu mỗi nét.</figcaption></figure>
</section>
${
  p.words.length
    ? `<section>
<h2>Từ có kanji ${ja(c)}</h2>
<table class="words"><thead><tr><th>Từ</th><th>Cách đọc</th><th>Bài</th></tr></thead><tbody>${wordRows}</tbody></table>
<p class="note">Từ trong các bài kanji JLPT của Practice Note; cột Bài là cấp có bài dùng từ đó.</p>
</section>`
    : ''
}
<section>
<h2>Học cùng bài</h2>
<p>Trong giáo trình kanji JLPT của Practice Note, ${ja(c)} nằm ở ${esc(place)}${
    lessonMates ? `, cùng các chữ ${lessonMates}` : ''
  }.</p>
${cross}
</section>
${cta('kanji', `Kanji ${ja(c)}`, `Chữ này ở <strong>${esc(place)}</strong>.`)}
${neighbours(prev, next, `../n${p.level}/`, `JLPT N${p.level}`)}
<p class="credit">Hình nét chữ trên trang này dựa trên <a href="https://kanjivg.tagaini.net">KanjiVG</a> © Ulrich Apel, CC BY-SA 3.0, và được chia sẻ theo cùng giấy phép đó. Âm đọc, số nét, bộ thủ: <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">KANJIDIC2</a>; cách đọc của từ: JMdict (EDRDG, CC BY-SA 4.0). Cấp JLPT: danh sách của Jonathan Waller (tanos.co.uk). <a href="../../nguon-du-lieu/">Chi tiết</a>.</p>
${ANIM_SCRIPT(2)}`;
  const path = `kanji/${c}/`;
  const image = card(cardFile('kanji', c), `Thứ tự nét kanji ${c}: ${n} nét, có đánh số · JLPT N${p.level}`, {
    panel: { art: art.defs + art.numbered },
    kicker: `Cách viết kanji · JLPT N${p.level}`,
    title: `Kanji <span class="big" lang="ja">${esc(c)}</span>`,
    sub: [
      [on, kun].filter(Boolean).length ? ja([on, kun].filter(Boolean).join('、')) : null,
      main ? esc(`Hán Việt: ${p.hv.readings.slice(0, 2).join(', ')}`) : null,
    ]
      .filter(Boolean)
      .join(' · '),
    chips: [[`${n} nét`, true], [`N${p.level} · Bài ${p.lesson.number}`], ['Có hình động']],
  });
  return {
    path,
    html: page({
      path,
      depth: 2,
      title,
      description,
      body,
      image,
      type: 'article',
      crumbs: [
        ['Practice Note', ''],
        ['Thứ tự nét', 'thu-tu-net/'],
        [`JLPT N${p.level}`, `kanji/n${p.level}/`],
        [c, path],
      ],
    }),
  };
}

// MARK: Indexes

function levelPage(kind, level, pages, course) {
  const hanzi = kind === 'hanzi';
  const name = hanzi ? `HSK ${level}` : `JLPT N${level}`;
  const path = hanzi ? `chu-han/hsk-${level}/` : `kanji/n${level}/`;
  const byChar = new Map(pages.map((p) => [p.c, p]));
  const lessons = course.find((l) => l.level === level).lessons;
  const count = lessons.reduce((s, x) => s + x.chars.filter((c) => byChar.has(c)).length, 0);
  const tag = hanzi ? zh : ja;
  const tile = (c) => {
    const p = byChar.get(c);
    if (!p) return '';
    const sub = hanzi ? p.pinyin[0] ?? '' : p.kd.on[0] ?? p.kd.kun[0] ?? '';
    const hv = hvMain(p.hv) ?? '';
    return `<li><a href="../${encodeURI(c)}/"><b>${tag(c)}</b><span>${hanzi ? esc(sub) : ja(sub)}</span><span>${esc(hv)}</span></a></li>`;
  };
  const list = lessons
    .map((x) => `<h2>Bài ${x.number}</h2><ul class="tiles">${x.chars.map(tile).join('')}</ul>`)
    .join('\n');
  const otherLevels = (hanzi ? [1, 2, 3, 4, 5, 6] : [5, 4, 3, 2, 1])
    .map((l) =>
      l === level
        ? `<strong>${hanzi ? `HSK ${l}` : `N${l}`}</strong>`
        : `<a href="../${hanzi ? `hsk-${l}` : `n${l}`}/">${hanzi ? `HSK ${l}` : `N${l}`}</a>`,
    )
    .join(' · ');
  const title = hanzi
    ? `Chữ Hán HSK ${level}: ${fmt(count)} chữ, thứ tự nét từng chữ`
    : `Kanji JLPT N${level}: ${fmt(count)} chữ, thứ tự nét từng chữ`;
  const description = hanzi
    ? `${fmt(count)} chữ Hán của HSK ${level} (HSK 2.0), chia theo ${lessons.length} bài như trong Practice Note. Mỗi chữ có thứ tự nét từng bước, hình động, pinyin, âm Hán Việt và từ ví dụ.`
    : `${fmt(count)} kanji JLPT N${level}, chia theo ${lessons.length} bài như trong Practice Note. Mỗi chữ có thứ tự nét từng bước, hình động, âm On, âm Kun, âm Hán Việt và từ ví dụ.`;
  const intro = hanzi
    ? `<p class="lede">${fmt(count)} chữ Hán mới của cấp HSK ${level} (HSK 2.0, ${lessons.length} bài). Mỗi bài khoảng mười chữ, theo thứ tự các chữ xuất hiện trong danh sách từ của cấp; chữ đã học ở cấp dưới không lặp lại. Chạm một chữ để xem thứ tự nét.</p>`
    : `<p class="lede">${fmt(count)} kanji của cấp JLPT N${level} (${lessons.length} bài), chữ thường gặp trước. Chạm một chữ để xem thứ tự nét, âm On, âm Kun và âm Hán Việt.</p>`;
  const body = `<h1>${esc(title)}</h1>
${intro}
<p class="levels">${otherLevels}</p>
${list}
${cta(kind, 'Các chữ trên', `Các bài ${esc(name)} trong app giống hệt danh sách trên.`, 'Luyện viết các chữ này trong Practice Note')}`;
  const shown = lessons.flatMap((x) => x.chars.filter((c) => byChar.has(c))).slice(0, 9);
  const image = card(`assets/og/${hanzi ? `hsk-${level}` : `n${level}`}.png`, `${hanzi ? 'Chữ Hán' : 'Kanji'} ${name}: ${shown.join(' ')}… · ${fmt(count)} chữ`, {
    panel: { chars: shown.map((c) => [c, hanzi ? 'zh-Hans' : 'ja']) },
    kicker: `${hanzi ? 'Cách viết chữ Hán' : 'Cách viết kanji'} · ${name}`,
    title: `${hanzi ? 'Chữ Hán' : 'Kanji'} ${esc(name)}`,
    sub: `${fmt(count)} chữ · ${lessons.length} bài`,
    chips: [['Thứ tự nét', true], ['Hình động'], [hanzi ? 'Pinyin' : 'Âm On, Kun'], ['Âm Hán Việt']],
  });
  return {
    path,
    html: page({
      path,
      depth: 2,
      title,
      description,
      body,
      image,
      crumbs: [
        ['Practice Note', ''],
        ['Thứ tự nét', 'thu-tu-net/'],
        [name, path],
      ],
    }),
  };
}

function sectionPage(kind, course, pages) {
  const hanzi = kind === 'hanzi';
  const path = hanzi ? 'chu-han/' : 'kanji/';
  const counts = new Map();
  for (const p of pages) counts.set(p.level, (counts.get(p.level) ?? 0) + 1);
  const items = course
    .map((l) => {
      const name = hanzi ? `HSK ${l.level}` : `JLPT N${l.level}`;
      const href = hanzi ? `hsk-${l.level}/` : `n${l.level}/`;
      const sample = l.lessons[0].chars.slice(0, 8).join(' ');
      return `<li><a href="${href}"><b>${name}</b> · ${fmt(counts.get(l.level) ?? 0)} chữ, ${l.lessons.length} bài</a><br><span class="sample">${
        hanzi ? zh(sample) : ja(sample)
      }</span></li>`;
    })
    .join('');
  const total = pages.length;
  const title = hanzi ? `Thứ tự nét ${fmt(total)} chữ Hán HSK 1–6` : `Thứ tự nét ${fmt(total)} kanji JLPT N5–N1`;
  const description = hanzi
    ? `Cách viết ${fmt(total)} chữ Hán trong HSK 2.0 cấp 1 đến 6: thứ tự nét từng bước, hình động, pinyin, âm Hán Việt, bộ thủ và từ ví dụ, chia theo bài như giáo trình Practice Note.`
    : `Cách viết ${fmt(total)} kanji JLPT từ N5 đến N1: thứ tự nét từng bước, hình động, âm On, âm Kun, âm Hán Việt, bộ thủ và từ ví dụ, chia theo bài như giáo trình Practice Note.`;
  const body = `<h1>${esc(title)}</h1>
<p class="lede">${
    hanzi
      ? 'Chọn cấp HSK. Mỗi chữ có một trang riêng với thứ tự nét đánh số, hình động, pinyin, âm Hán Việt và các từ HSK chứa chữ đó.'
      : 'Chọn cấp JLPT. Mỗi kanji có một trang riêng với thứ tự nét đánh số, hình động, âm On, âm Kun, âm Hán Việt và từ ví dụ.'
  }</p>
<ul class="levels-list">${items}</ul>`;
  // Nine characters from across the levels: the first ones of each level, in turn.
  const firsts = course.map((l) => l.lessons.flatMap((x) => x.chars));
  const shown = [];
  for (let i = 0; shown.length < 9 && i < 9; i++) for (const f of firsts) if (shown.length < 9 && f[i]) shown.push(f[i]);
  const image = card(`assets/og/${hanzi ? 'chu-han' : 'kanji'}.png`, `${hanzi ? 'Chữ Hán HSK 1–6' : 'Kanji JLPT N5–N1'}: ${shown.join(' ')}… · ${fmt(total)} chữ`, {
    panel: { chars: shown.map((c) => [c, hanzi ? 'zh-Hans' : 'ja']) },
    kicker: hanzi ? 'Cách viết chữ Hán · HSK 1–6' : 'Cách viết kanji · JLPT N5–N1',
    title: hanzi ? 'Chữ Hán HSK' : 'Kanji JLPT',
    sub: `${fmt(total)} chữ, chia theo bài`,
    chips: [['Thứ tự nét', true], ['Hình động'], [hanzi ? 'Pinyin' : 'Âm On, Kun'], ['Âm Hán Việt']],
  });
  return {
    path,
    html: page({
      path,
      depth: 1,
      title,
      description,
      body,
      image,
      crumbs: [
        ['Practice Note', ''],
        ['Thứ tự nét', 'thu-tu-net/'],
        [hanzi ? 'Chữ Hán HSK' : 'Kanji JLPT', path],
      ],
    }),
  };
}

function hubPage(hanzi, kanji) {
  const path = 'thu-tu-net/';
  const level = (href, name, n) => `<li><a href="${href}">${name}</a> <span class="note">${fmt(n)} chữ</span></li>`;
  const count = (pages, l) => pages.filter((p) => p.level === l).length;
  const body = `<h1>Thứ tự nét chữ Hán và kanji</h1>
<p class="lede">Cách viết từng chữ Hán trong HSK 1–6 và từng kanji trong JLPT N5–N1: thứ tự nét đánh số từng bước, hình động, âm Hán Việt, pinyin hoặc âm On và Kun, bộ thủ và từ ví dụ. Các chữ được chia theo bài như giáo trình trong app Practice Note.</p>
<div class="two">
<section><h2><a href="../chu-han/">Chữ Hán HSK</a></h2><p>${fmt(hanzi.length)} chữ của HSK 2.0.</p><ul>${[1, 2, 3, 4, 5, 6]
    .map((l) => level(`../chu-han/hsk-${l}/`, `HSK ${l}`, count(hanzi, l)))
    .join('')}</ul></section>
<section><h2><a href="../kanji/">Kanji JLPT</a></h2><p>${fmt(kanji.length)} kanji từ N5 đến N1.</p><ul>${[5, 4, 3, 2, 1]
    .map((l) => level(`../kanji/n${l}/`, `JLPT N${l}`, count(kanji, l)))
    .join('')}</ul></section>
</div>
<section>
<h2>Viết đúng thứ tự nét để làm gì?</h2>
<p>Viết đúng thứ tự giúp chữ cân và đẹp hơn, viết nhanh hơn, dễ nhớ mặt chữ hơn, và giúp bạn đọc được chữ viết tay của người khác. Chữ Hán và kanji theo cùng các quy tắc chung: trên trước dưới sau, trái trước phải sau, ngang trước sổ sau, ngoài trước trong sau rồi mới đóng khung. Một số chữ được viết khác nhau giữa Trung Quốc và Nhật, nên mỗi chữ có trang riêng cho từng bên.</p>
</section>
${cta('hanzi', 'Mọi chữ ở đây', 'Bài học trong app giống hệt cách chia bài trên các trang này.', 'Luyện viết trong Practice Note')}`;
  return {
    path,
    html: page({
      path,
      depth: 1,
      image: HUB_CARD,
      title: 'Thứ tự nét chữ Hán HSK và kanji JLPT: cách viết từng chữ',
      description: `Cách viết ${fmt(hanzi.length)} chữ Hán HSK 1–6 và ${fmt(kanji.length)} kanji JLPT N5–N1: thứ tự nét đánh số từng bước, hình động, âm Hán Việt, pinyin, âm On và Kun, từ ví dụ.`,
      body,
      crumbs: [
        ['Practice Note', ''],
        ['Thứ tự nét', path],
      ],
    }),
  };
}

function creditsPage() {
  const path = 'nguon-du-lieu/';
  const licence = (f) => `<pre>${esc(readFileSync(join(DATA, f), 'utf8'))}</pre>`;
  const body = `<h1>Nguồn dữ liệu và giấy phép</h1>
<p class="lede">Các trang thứ tự nét được dựng tự động từ các bộ dữ liệu mở dưới đây, không có nội dung nào được viết tay cho từng chữ. Nghĩa tiếng Việt của chữ chưa được đưa vào vì chưa có nguồn mở nào ghi rõ giấy phép.</p>

<h2>Nét chữ Hán: Make Me a Hanzi</h2>
<p>Hình nét và thứ tự nét chữ Hán lấy từ <a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a> (Shaunak Kishore), tệp graphics.txt, commit bddc96d. Tệp này dựng từ phông Arphic PL KaitiM GB và Arphic PL UKai, phát hành theo <a href="ARPHICPL.txt">Arphic Public License</a> (© 1999 Arphic Technology Co., Ltd.); hình nét trên các trang chữ Hán cũng theo giấy phép đó. Pinyin, bộ thủ và thành phần chữ lấy từ dictionary.txt của cùng dự án, theo <a href="https://www.gnu.org/licenses/lgpl-3.0.html">GNU LGPL phiên bản 3 trở lên</a>. App Practice Note dùng cùng nguồn này.</p>

<h2>Nét kanji: KanjiVG</h2>
<p>Hình nét, thứ tự nét và vị trí số nét của kanji lấy từ <a href="https://kanjivg.tagaini.net">KanjiVG</a>, bản r20260714, Copyright (C) 2009–2026 Ulrich Apel, theo giấy phép <a href="https://creativecommons.org/licenses/by-sa/3.0/">Creative Commons Attribution-ShareAlike 3.0</a>. Hình nét trên các trang kanji là tác phẩm phái sinh của KanjiVG và được chia sẻ theo cùng giấy phép CC BY-SA 3.0.</p>

<h2>Âm đọc kanji, từ tiếng Nhật: KANJIDIC2 và JMdict</h2>
<p>Âm On, âm Kun, số nét, bộ thủ, lớp học và một phần âm Hán Việt lấy từ <a href="https://www.edrdg.org/wiki/index.php/KANJIDIC_Project">KANJIDIC2</a>; cách đọc của từ tiếng Nhật lấy từ <a href="https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project">JMdict</a>. Hai tệp này là tài sản của Electronic Dictionary Research and Development Group và được dùng theo <a href="https://www.edrdg.org/edrdg/licence.html">giấy phép của nhóm</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Bản JSON dùng ở đây do <a href="https://github.com/scriptin/jmdict-simplified">jmdict-simplified</a> chuyển đổi, bản 3.6.2+20261208010459.</p>
${licence('EDRDG-LICENCE.txt')}

<h2>Âm Hán Việt, pinyin, chữ phồn thể: Unihan</h2>
<p>Âm Hán Việt (kVietnamese), pinyin dự phòng (kMandarin), chữ phồn thể (kTraditionalVariant) và số nét dùng để đối chiếu lấy từ <a href="https://www.unicode.org/charts/unihan.html">Unihan Database</a>, Unicode 17.0.0. Copyright © 1991–2025 Unicode, Inc. Dùng theo <a href="https://www.unicode.org/license.txt">Unicode License v3</a>. Âm Hán Việt ưu tiên KANJIDIC2, vì Unihan ghi chung cả âm Nôm; khi chỉ Unihan có và có nhiều âm, trang ghi rõ điều đó.</p>

<h2>Danh sách HSK và bài học</h2>
<p>Chữ và từ của HSK 2.0 cấp 1–6, cùng pinyin của từ, lấy từ <a href="https://github.com/drkameleon/complete-hsk-vocabulary">Complete HSK Vocabulary</a> (commit 7ac65bf). Cách chia bài là của app Practice Note.</p>
${licence('HSK-LICENCE.txt')}

<h2>Danh sách JLPT</h2>
<p>Cấp JLPT của từng kanji lấy từ <a href="https://github.com/davidluzgouveia/kanji-data">Kanji Data</a>, vốn lấy từ <a href="http://www.tanos.co.uk/jlpt/">danh sách JLPT của Jonathan Waller</a> (CC BY). JLPT levels © Jonathan Waller, tanos.co.uk.</p>
${licence('JLPT-LICENCE.txt')}

<h2>Mã nguồn</h2>
<p>Các trang được dựng bằng scripts/build-characters.mjs trong kho mã của trang này; hình động nét chữ do assets/strokes.js vẽ, không dùng thư viện ngoài.</p>`;
  return {
    path,
    html: page({
      path,
      depth: 1,
      image: HUB_CARD,
      title: 'Nguồn dữ liệu và giấy phép · Practice Note',
      description:
        'Nguồn dữ liệu của các trang thứ tự nét chữ Hán và kanji: Make Me a Hanzi, KanjiVG, KANJIDIC2, JMdict, Unihan, Complete HSK Vocabulary, Kanji Data, và giấy phép của từng nguồn.',
      body,
      crumbs: [
        ['Practice Note', ''],
        ['Nguồn dữ liệu', path],
      ],
    }),
  };
}

// MARK: Home page and 404

const HOME_MARK = /<!-- head:start[^>]*-->[\s\S]*?<!-- head:end -->/;

/** The part of index.html's <head> between its head:start and head:end comments. */
function homeHead(hanziCount, kanjiCount) {
  const image = card('assets/og/home.png', 'Practice Note: vở luyện viết chữ Hán, Nhật, Hàn cho iPad, iPhone và Android', {
    panel: { icon: true },
    kicker: 'Vở luyện viết tay',
    title: 'Practice Note',
    sub: 'Giấy tập tô chữ Hán, Nhật, Hàn có nét đỏ chỉ thứ tự nét, ghi chú viết tay và thẻ ghi nhớ',
    chips: [['iPad', true], ['iPhone', true], ['Android', true]],
    brand: false,
  });
  const description = `App ghi chú viết tay cho iPad, iPhone, Android: AI viết bằng chữ giống tay bạn, viết lên PDF, dịch, flash card, đề thi thử, giấy tập tô chữ Hán, Nhật, Hàn. Kèm thứ tự nét ${fmt(hanziCount + kanjiCount)} chữ.`;
  // Only facts from the store listings (free-note docs/app-store/listing.md); no price or rating.
  const app = {
    '@type': 'MobileApplication',
    '@id': `${SITE}#app`,
    name: 'Practice Note',
    alternateName: 'Practice Note: Ghi chú & Học',
    description:
      'App ghi chú viết tay có AI viết bằng nét chữ giống tay bạn, viết lên PDF và Word, tìm chữ viết tay, băng che, flash card và đề thi thử; giấy tập tô chữ Hán, Nhật, Hàn có nét đỏ chỉ thứ tự nét.',
    featureList: FEATURES.map((f) => f.vi.name),
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'iOS, iPadOS, Android',
    url: SITE,
    image: url('assets/icons/icon-512.png'),
    installUrl: `https://apps.apple.com/app/id${APP_STORE_ID}`,
    sameAs: [`https://apps.apple.com/app/id${APP_STORE_ID}`, 'https://play.google.com/store/apps/details?id=com.minhle.practicenote'],
    inLanguage: ['vi', 'en', 'zh-Hans', 'zh-Hant', 'ja', 'ko'],
    author: { '@type': 'Person', name: 'Minh Le' },
  };
  const site = { '@type': 'WebSite', '@id': `${SITE}#website`, name: 'Practice Note', url: SITE, inLanguage: 'vi', about: { '@id': `${SITE}#app` } };
  return `<!-- head:start (written by scripts/build-characters.mjs: edit there, then rebuild) -->
${head({
  title: 'Practice Note: app ghi chú viết tay có AI, luyện viết chữ Hán, Nhật, Hàn',
  description,
  canonical: SITE,
  image,
  base: '',
  ld: [{ '@graph': [site, app] }],
})}
<link rel="alternate" hreflang="vi" href="${SITE}"><link rel="alternate" hreflang="en" href="${SITE}en/"><link rel="alternate" hreflang="x-default" href="${SITE}en/">
<!-- head:end -->`;
}

/** GitHub Pages serves 404.html for any missing address, so its links are absolute. */
function notFoundPage() {
  const image = { file: 'assets/og/home.png', alt: 'Practice Note: vở luyện viết chữ Hán, Nhật, Hàn' };
  return `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${head({ title: 'Không tìm thấy trang · Practice Note', description: 'Trang này không có hoặc đã chuyển chỗ.', image, base: SITE, robots: 'noindex', appBanner: false })}
<link rel="stylesheet" href="${SITE}assets/chars.css">
</head><body><main>
<h1>Không tìm thấy trang</h1>
<p class="lede">Trang bạn mở không có hoặc đã chuyển chỗ. Có thể bạn đang tìm:</p>
<ul class="levels-list">
<li><a href="${SITE}thu-tu-net/">Thứ tự nét chữ Hán và kanji</a></li>
<li><a href="${SITE}chu-han/">Chữ Hán HSK 1–6</a>: ${[1, 2, 3, 4, 5, 6].map((l) => `<a href="${SITE}chu-han/hsk-${l}/">HSK ${l}</a>`).join(' · ')}</li>
<li><a href="${SITE}kanji/">Kanji JLPT N5–N1</a>: ${[5, 4, 3, 2, 1].map((l) => `<a href="${SITE}kanji/n${l}/">N${l}</a>`).join(' · ')}</li>
<li><a href="${SITE}">Practice Note: hỗ trợ và câu hỏi thường gặp</a></li>
</ul>
<footer><a href="${SITE}">Practice Note</a> · <a href="${SITE}privacy.html">Chính sách quyền riêng tư</a> · © 2026 Minh Le</footer>
</main></body></html>
`;
}

// MARK: Writing

function write(path, html) {
  const file = join(ROOT, path, path.endsWith('/') ? 'index.html' : '');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const pageFile = (path) => join(ROOT, path, path === '' || path.endsWith('/') ? 'index.html' : '');

// What each generated page looked like before, so the sitemap's lastmod moves only for pages that
// changed.
const before = new Map();
const walk = (dir) =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : [];
for (const dir of GENERATED_DIRS) {
  for (const f of walk(join(ROOT, dir))) if (f.endsWith('index.html')) before.set(f, sha1(readFileSync(f)));
}
const lastmodBefore = new Map(
  existsSync(join(ROOT, 'sitemap.xml'))
    ? [...readFileSync(join(ROOT, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2]])
    : [],
);

for (const dir of GENERATED_DIRS) rmSync(join(ROOT, dir), { recursive: true, force: true });

const hanzi = buildHanzi();
const kanji = buildKanji();
const hanziSet = new Set(hanzi.pages.map((p) => p.c));
const kanjiSet = new Set(kanji.pages.map((p) => p.c));
const out = [];

const hubChars = [
  ...hanzi.course[0].lessons[0].chars.slice(0, 5).map((c) => [c, 'zh-Hans']),
  ...kanji.course[0].lessons.flatMap((x) => x.chars).filter((c) => !hanzi.course[0].lessons[0].chars.slice(0, 5).includes(c)).slice(0, 4).map((c) => [c, 'ja']),
];
const HUB_CARD = card('assets/og/thu-tu-net.png', `Thứ tự nét ${fmt(hanzi.pages.length)} chữ Hán HSK và ${fmt(kanji.pages.length)} kanji JLPT`, {
  panel: { chars: hubChars },
  kicker: 'Cách viết chữ Hán và kanji',
  title: 'Thứ tự nét',
  sub: `${fmt(hanzi.pages.length)} chữ HSK · ${fmt(kanji.pages.length)} kanji`,
  chips: [['Thứ tự nét', true], ['Hình động'], ['Âm Hán Việt']],
});

for (const [i, p] of hanzi.pages.entries()) {
  out.push(hanziPage(p, hanzi.pages[i - 1]?.c, hanzi.pages[i + 1]?.c, kanjiSet));
}
for (const [i, p] of kanji.pages.entries()) {
  out.push(kanjiPage(p, kanji.pages[i - 1]?.c, kanji.pages[i + 1]?.c, hanziSet));
}
for (const l of hanzi.course) out.push(levelPage('hanzi', l.level, hanzi.pages, hanzi.course));
for (const l of kanji.course) out.push(levelPage('kanji', l.level, kanji.pages, kanji.course));
out.push(sectionPage('hanzi', hanzi.course, hanzi.pages));
out.push(sectionPage('kanji', kanji.course, kanji.pages));
out.push(hubPage(hanzi.pages, kanji.pages));
out.push(creditsPage());

for (const { path, html } of out) write(path, html);
copyFileSync(join(SRC, 'ARPHICPL.TXT'), join(ROOT, 'nguon-du-lieu', 'ARPHICPL.txt'));

// The home page is written by hand except for its <head> block.
const homeFile = join(ROOT, 'index.html');
const home = readFileSync(homeFile, 'utf8');
if (!HOME_MARK.test(home)) {
  console.error('index.html has no <!-- head:start --> … <!-- head:end --> block');
  process.exit(1);
}
writeFileSync(homeFile, home.replace(HOME_MARK, homeHead(hanzi.pages.length, kanji.pages.length)));
writeFileSync(join(ROOT, '404.html'), notFoundPage());

// The cards scripts/render-cards.mjs draws.
writeFileSync(join(SRC, 'cards.json'), JSON.stringify(cards));

// The sitemap lists the hand-written pages too. Under 50,000 URLs it is one file. A generated page
// keeps its lastmod while its HTML stays the same; a hand-written page's is its last commit, or
// today while it has changes not yet committed.
const handWritten = ['', 'privacy.html', 'privacy-en.html', 'privacy-android.html', 'privacy-android-en.html'];
const urls = [...handWritten, ...out.map((o) => o.path)];
const today = new Date().toISOString().slice(0, 10);
const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
const lastmod = (path) => {
  const file = pageFile(path);
  if (handWritten.includes(path)) {
    const rel = path || 'index.html';
    if (git('diff', '--quiet', 'HEAD', '--', rel).status !== 0) return today;
    return git('log', '-1', '--format=%cs', '--', rel).stdout.trim() || today;
  }
  const old = lastmodBefore.get(url(path));
  return old && before.get(file) === sha1(readFileSync(file)) ? old : today;
};
writeFileSync(
  join(ROOT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${esc(url(u))}</loc><lastmod>${lastmod(u)}</lastmod></url>`).join('\n')}
</urlset>
`,
);
writeFileSync(join(ROOT, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);

const problems = [...hanzi.problems, ...kanji.problems];
console.log(
  `${hanzi.pages.length} chữ Hán, ${kanji.pages.length} kanji, ${out.length} pages, ${urls.length} URLs in sitemap.xml, ${cards.length} cards (draw them: node --experimental-websocket scripts/render-cards.mjs)`,
);
const noHV = [...hanzi.pages, ...kanji.pages].filter((p) => !p.hv).map((p) => p.c);
if (noHV.length) console.log(`no Hán Việt reading (left out): ${noHV.length} ${noHV.join('')}`);
if (problems.length) console.log(`notes:\n  ${problems.join('\n  ')}`);
