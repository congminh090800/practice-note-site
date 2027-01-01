// Writes the feature pages from scripts/data/features.mjs: tinh-nang/ (Vietnamese), en/ (the English
// home) and en/features/, the feature list on index.html, their sitemap entries and card specs.
// Run it after scripts/build-characters.mjs, which writes the sitemap and card list anew.
// Plain Node 18+, no packages; the screenshots need `cwebp`:
//   node scripts/build-features.mjs [--shots <kit folder>]
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURES, PLANS } from './data/features.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);
const SITE = readFileSync(join(HERE, 'build-characters.mjs'), 'utf8').match(/^const SITE = '([^']+)'/m)[1];
const args = process.argv.slice(2);
const KIT = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null;
const APP_ID = '6836213531';
const LANGS = ['vi', 'en'];

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LD = (o) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o }).replace(/</g, '\\u003c')}</script>`;

const T = {
  vi: {
    list: 'tinh-nang/', home: '', locale: 'vi_VN', all: 'Tất cả tính năng', homeName: 'Practice Note',
    how: 'Cách dùng', what: 'Làm được gì', limits: 'Cần biết trước', faq: 'Câu hỏi thường gặp', more: 'Tính năng khác',
    on: 'Có trên', cost: 'Chi phí', needs: 'Yêu cầu máy', req: 'iOS 18 hoặc iPadOS 18 trở lên; Android 10 trở lên', crumbs: 'Đường dẫn',
    ios: 'Tải trên App Store', android: 'Tải trên Google Play', get: 'Dùng thử Practice Note',
    getText: 'Tải miễn phí, không cần tài khoản, không quảng cáo.', privacy: ['privacy.html', 'Chính sách quyền riêng tư'], other: 'English',
    kicker: 'Tính năng', plans: 'Miễn phí và các gói', planNote: 'Giá theo từng nước, xem trong app, trên App Store hoặc Google Play.',
    listTitle: 'Tất cả tính năng của Practice Note, app ghi chú viết tay có AI',
    listDesc: 'Danh sách đầy đủ tính năng của Practice Note trên iPad, iPhone và Android: AI, PDF, dịch, tập tô, flash card, thi thử, băng che, bút; cái nào miễn phí, cái nào cần gói.',
    listLede: 'Practice Note là app ghi chú viết tay cho iPad, iPhone và Android, có AI viết ngay trên trang và bộ công cụ cho người học tiếng Trung, Nhật, Hàn. Dưới đây là toàn bộ tính năng, kèm nơi dùng được và phần nào cần gói.',
    table: ['Tính năng', 'Có trên', 'Chi phí'], fit: 'Hợp với ai',
    fits: ['Người học tiếng Trung, Nhật, Hàn muốn tập viết và ôn từ.', 'Học sinh, sinh viên ghi chú tay, viết lên PDF, tự kiểm tra bằng băng che và flash card.', 'Người muốn AI giúp lập bảng, vẽ sơ đồ, tóm tắt mà vẫn giữ trang vở viết tay.'],
    unfit: 'Chưa có', unfits: ['Ghi âm bài giảng gắn với ghi chú.', 'Cùng viết một ghi chú với người khác.', 'Đồng bộ đám mây trên Android.', 'Bản web hay bản riêng cho Windows.'],
  },
  en: {
    list: 'en/features/', home: 'en/', locale: 'en_US', all: 'All features', homeName: 'Practice Note',
    how: 'How to use it', what: 'What it does', limits: 'Good to know', faq: 'Questions', more: 'Other features',
    on: 'Available on', cost: 'Cost', needs: 'Requires', req: 'iOS 18 or iPadOS 18 or later; Android 10 or later', crumbs: 'Breadcrumb',
    ios: 'Get it on the App Store', android: 'Get it on Google Play', get: 'Try Practice Note',
    getText: 'Free to download, with no account and no ads.', privacy: ['privacy-en.html', 'Privacy policy'], other: 'Tiếng Việt',
    kicker: 'Features', plans: 'Free and paid plans', planNote: 'Prices differ by country: see them in the app, on the App Store or on Google Play.',
    listTitle: 'All Practice Note features: a handwriting note app with AI',
    listDesc: 'Every Practice Note feature on iPad, iPhone and Android: AI writing, PDFs, translation, tracing worksheets, flashcards, practice tests, cover tape, pens; free or paid.',
    listLede: 'Practice Note is a handwriting note app for iPad, iPhone and Android, with an AI that writes on the page and tools for people learning Chinese, Japanese and Korean. This is every feature, where it runs, and which parts need a plan.',
    table: ['Feature', 'Available on', 'Cost'], fit: 'Who it suits',
    fits: ['People learning Chinese, Japanese or Korean who want to practice writing and review words.', 'Students who take notes by hand, write on PDFs, and test themselves with cover tape and flash cards.', 'Anyone who wants AI to make tables, diagrams and summaries while keeping a handwritten page.'],
    unfit: 'Not in the app', unfits: ['Lecture recording linked to notes.', 'Writing in one note with other people.', 'Cloud sync on Android.', 'A web version or a separate Windows app.'],
  },
};
const other = (l) => (l === 'vi' ? 'en' : 'vi');
const pathOf = (f, l) => `${T[l].list}${f.slug[l]}/`;
const store = (l, id) => ({
  ios: `https://apps.apple.com/app/apple-store/id${APP_ID}?pt=129822590&ct=web-${l}-${id}&mt=8`,
  android: `https://play.google.com/store/apps/details?id=com.minhle.practicenote&referrer=${encodeURIComponent(`utm_source=seo&utm_medium=web&utm_campaign=web-${l}-${id}`)}`,
});

// MARK: Screenshots, taken from the kit on the owner's Mac; the site keeps the WebP copies.

const SHOT_DIR = 'assets/features';
const shotFile = (img, l) => `${SHOT_DIR}/${l}-${img.replace('shot:', '').replace('/', '-')}.webp`;
const SHOT_SETS = { search: '2026-12-22-fun-search', lockin: '2026-12-17-lockin' };
function sourceOf(img, l) {
  if (!img.startsWith('shot:')) return join(KIT, 'features-flat', `${l}-${img}.png`);
  const [set, name] = img.slice(5).split('/');
  return join(KIT, 'shots', `${SHOT_SETS[set]}-${l}`, set, `${name}.png`);
}
if (KIT) {
  mkdirSync(join(ROOT, SHOT_DIR), { recursive: true });
  for (const l of LANGS) for (const img of new Set(FEATURES.flatMap((f) => f.imgs))) {
    const r = spawnSync('cwebp', ['-quiet', '-q', '80', '-resize', '900', '0', sourceOf(img, l), '-o', join(ROOT, shotFile(img, l))], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${sourceOf(img, l)}: ${r.stderr}`);
  }
}
/** Width and height of a WebP that cwebp wrote (a lossy VP8 frame). */
function sizeOf(file) {
  const b = readFileSync(join(ROOT, file));
  if (b.toString('latin1', 12, 16) !== 'VP8 ') throw new Error(`${file}: not a lossy WebP`);
  return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}
const figure = (img, l, alt, up, eager) => {
  const file = shotFile(img, l);
  const [w, h] = sizeOf(file);
  return `<img src="${up}${file}" width="${w}" height="${h}" alt="${esc(alt)}"${eager ? '' : ' loading="lazy"'}>`;
};

// MARK: Links to the stroke-order pages, so Google reaches single characters from pages it already knows.
// Vietnamese pages only: the character pages are in Vietnamese.

/** The characters of a level in lesson order, read from the level page build-characters.mjs wrote. */
function charsOf(section, level) {
  const html = readFileSync(join(ROOT, section, level, 'index.html'), 'utf8');
  const found = [...html.matchAll(/<li><a href="\.\.\/([^"/]+)\/"><b>/g)].map((m) => m[1]);
  if (!found.length) throw new Error(`${section}/${level}: no characters found`);
  return [...new Set(found)];
}
const CHAR_SETS = [
  { name: 'Chữ Hán HSK 1', section: 'chu-han', level: 'hsk-1', lang: 'zh-Hans', levels: [1, 2, 3, 4, 5, 6].map((n) => [`HSK ${n}`, `hsk-${n}`]) },
  { name: 'Kanji JLPT N5', section: 'kanji', level: 'n5', lang: 'ja', levels: [5, 4, 3, 2, 1].map((n) => [`N${n}`, `n${n}`]) },
].map((x) => ({ ...x, chars: charsOf(x.section, x.level) }));
/** How many characters of each level a feature page links to. */
const CHAR_LINKS = { tracing: 40, stroke: Infinity, courses: Infinity };
const charLinks = (up, count, h = 'h3') => CHAR_SETS.map((x) => `<${h}>${x.name}</${h}>
<p class="chars" lang="${x.lang}">${x.chars.slice(0, count).map((c) => `<a href="${up}${x.section}/${c}/">${decodeURIComponent(c)}</a>`).join(' ')}</p>
<p>Xem cả cấp: ${x.levels.map(([n, d]) => `<a href="${up}${x.section}/${d}/">${n}</a>`).join(' · ')}</p>`).join('\n');

// MARK: Pages

const cards = [];
function document_({ l, path, alt, title, desc, crumbs, body, ld = [], cardId, cardTitle, cardSub }) {
  const t = T[l];
  const up = '../'.repeat(path.split('/').length - 1);
  const image = `assets/og/features/${l}-${cardId}.png`;
  cards.push({ file: image, spec: { panel: { icon: true }, kicker: t.kicker, title: cardTitle, sub: cardSub, chips: [['iPad', true], ['iPhone', true], ['Android', true]], brand: false } });
  const url = SITE + path;
  const pair = { [l]: url, [other(l)]: SITE + alt };
  const list = { '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, p], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + p })) };
  const html = `<!doctype html>
<html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="vi" href="${pair.vi}"><link rel="alternate" hreflang="en" href="${pair.en}"><link rel="alternate" hreflang="x-default" href="${pair.en}">
<meta name="theme-color" content="#F4EDDD">
<link rel="icon" type="image/png" sizes="32x32" href="${up}assets/icons/icon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="${up}assets/icons/icon-192.png">
<link rel="apple-touch-icon" href="${up}assets/icons/apple-touch-icon.png">
<link rel="manifest" href="${up}manifest.webmanifest">
<meta name="apple-itunes-app" content="app-id=${APP_ID}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Practice Note"><meta property="og:locale" content="${t.locale}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}${image}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${esc(cardTitle)}">
<meta name="twitter:card" content="summary_large_image">
${[...(crumbs.length > 1 ? [list] : []), ...ld].map(LD).join('\n')}
<link rel="stylesheet" href="${up}assets/chars.css"><link rel="stylesheet" href="${up}assets/features.css">
</head><body><main>
<nav class="crumbs" aria-label="${t.crumbs}">${crumbs.map(([n, p], i) => (i === crumbs.length - 1 ? `<span>${esc(n)}</span>` : `<a href="${up}${p || 'index.html'}">${esc(n)}</a>`)).join(' › ')} <a class="lang" lang="${other(l)}" hreflang="${other(l)}" href="${up}${alt || 'index.html'}">${t.other}</a></nav>
${body(up)}
<footer><a href="${up}${t.home || 'index.html'}">Practice Note</a> · <a href="${up}${t.list}">${t.all}</a> · <a href="${up}${t.privacy[0]}">${t.privacy[1]}</a> · © 2026 Minh Le</footer>
</main></body></html>
`;
  return { path, html };
}
const ul = (xs, tag = 'ul') => `<${tag}>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</${tag}>`;
const cta = (l, id) => `<section class="cta"><h2>${T[l].get}</h2><p>${T[l].getText}</p><p class="stores"><a class="btn" href="${esc(store(l, id).ios)}">${T[l].ios}</a> <a class="btn alt" href="${esc(store(l, id).android)}">${T[l].android}</a></p></section>`;
const faqs = (l, xs) => `<section><h2>${T[l].faq}</h2>${xs.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}</section>`;
const faqLD = (xs) => ({ '@type': 'FAQPage', mainEntity: xs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
const plans = (l) => `<section><h2>${T[l].plans}</h2><dl class="plans">${PLANS[l].map(([n, d]) => `<dt>${esc(n)}</dt><dd>${esc(d)}</dd>`).join('')}</dl><p class="note">${T[l].planNote}</p></section>`;

function featurePage(f, l) {
  const t = T[l];
  const c = f[l];
  return document_({
    l, path: pathOf(f, l), alt: pathOf(f, other(l)), title: c.title, desc: c.desc, cardId: f.id, cardTitle: c.name, cardSub: c.title,
    crumbs: [[t.homeName, t.home], [t.all, t.list], [c.name, pathOf(f, l)]],
    ld: [faqLD(c.faq)],
    body: (up) => `<h1>${esc(c.title)}</h1>
<p class="answer">${esc(c.answer)}</p>
<dl class="facts"><dt>${t.on}</dt><dd>${esc(f.on[l])}</dd><dt>${t.cost}</dt><dd>${esc(f.cost[l])}</dd><dt>${t.needs}</dt><dd>${t.req}</dd></dl>
<div class="shots n${f.imgs.length}">${f.imgs.map((img, i) => figure(img, l, `Practice Note: ${c.name} (${i + 1}/${f.imgs.length})`, up, i === 0)).join('')}</div>
<section><h2>${t.what}</h2>${ul(c.points)}</section>
<section><h2>${t.how}</h2>${ul(c.steps, 'ol')}</section>
<section><h2>${t.limits}</h2>${ul(c.limits)}</section>
${faqs(l, c.faq)}
${l === 'vi' && CHAR_LINKS[f.id] ? `<section><h2><a href="${up}thu-tu-net/">Thứ tự nét từng chữ</a></h2><p>Chạm vào một chữ để xem nét đánh số, hình động, cách đọc và từ ví dụ.</p>
${charLinks(up, CHAR_LINKS[f.id])}</section>
` : ''}${cta(l, f.id)}
<section><h2>${t.more}</h2><ul class="more">${FEATURES.filter((x) => x !== f).map((x) => `<li><a href="${up}${pathOf(x, l)}">${esc(x[l].name)}</a></li>`).join('')}</ul></section>`,
  });
}
const blocks = (l, up) => FEATURES.map((f) => `<section class="feature"><h2><a href="${up}${pathOf(f, l)}">${esc(f[l].name)}</a></h2><p>${esc(f[l].answer)}</p>${ul(f[l].points)}</section>`).join('\n');

function listPage(l) {
  const t = T[l];
  return document_({
    l, path: t.list, alt: T[other(l)].list, title: t.listTitle, desc: t.listDesc, cardId: 'all', cardTitle: t.all, cardSub: t.listTitle,
    crumbs: [[t.homeName, t.home], [t.all, t.list]],
    body: (up) => `<h1>${esc(t.listTitle)}</h1>
<p class="answer">${esc(t.listLede)}</p>
<div class="scroll"><table class="words"><thead><tr>${t.table.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${FEATURES.map((f) => `<tr><td><a href="${up}${pathOf(f, l)}">${esc(f[l].name)}</a></td><td>${esc(f.on[l])}</td><td>${esc(f.cost[l])}</td></tr>`).join('')}</tbody></table></div>
${blocks(l, up)}
${plans(l)}
<section><h2>${t.fit}</h2>${ul(t.fits)}</section>
<section><h2>${t.unfit}</h2>${ul(t.unfits)}</section>
${cta(l, 'all')}`,
  });
}

const EN_FAQ = [
  ['What is Practice Note?', 'A handwriting note app for iPad, iPhone and Android. You write with a finger, an Apple Pencil or a stylus; an AI can write on the page in handwriting like yours; and it makes tracing worksheets for Chinese, Japanese and Korean.'],
  ['Is Practice Note free?', 'It is free to download, with no ads and no account. Writing, PDFs, worksheets from your own text, flash cards and handwriting search are free. AI uses credits, and some features need the Basic or Premium plan. Students can ask for the free Pioneer plan.'],
  ['Does it work offline?', 'Yes. Writing, notes, worksheets and flash cards work offline. AI features and Translate need a connection.'],
  ['Which languages is the app in?', 'English, Vietnamese, Simplified and Traditional Chinese, Japanese and Korean. Translate covers over 100 languages.'],
  ['Where are my notes kept?', 'On your device. On iPad and iPhone you can turn on sync through your own iCloud. What you select is sent to a server only when you use an AI feature.'],
];
function englishHome() {
  const t = T.en;
  const title = 'Practice Note: handwriting note app with AI for iPad, iPhone and Android';
  const desc = 'Handwritten notes with an AI that writes like you, PDF and Word annotation, translation, flashcards, practice tests, and tracing worksheets for Chinese, Japanese and Korean.';
  const app = {
    '@type': 'MobileApplication', '@id': `${SITE}#app`, name: 'Practice Note', alternateName: 'Practice Note: Notes & Study', description: desc,
    applicationCategory: 'EducationalApplication', operatingSystem: 'iOS, iPadOS, Android', url: `${SITE}en/`, image: `${SITE}assets/icons/icon-512.png`,
    installUrl: `https://apps.apple.com/app/id${APP_ID}`,
    sameAs: [`https://apps.apple.com/app/id${APP_ID}`, 'https://play.google.com/store/apps/details?id=com.minhle.practicenote'],
    featureList: FEATURES.map((f) => f.en.name), inLanguage: ['vi', 'en', 'zh-Hans', 'zh-Hant', 'ja', 'ko'], author: { '@type': 'Person', name: 'Minh Le' },
  };
  return document_({
    l: 'en', path: 'en/', alt: '', title, desc, cardId: 'home', cardTitle: 'Practice Note', cardSub: 'Handwriting note app with AI', crumbs: [['Practice Note', 'en/']],
    ld: [app, faqLD(EN_FAQ)],
    body: (up) => `<h1>${esc(title)}</h1>
<p class="answer">Practice Note is a notebook you write in by hand. Its AI answers on the page in handwriting like yours, and it turns any Chinese, Japanese or Korean text into a tracing worksheet.</p>
<div class="shots n3">${['04-ai-writing-03-placed-on-page', '06-tracing-worksheets-04-worksheet-page', '11-cover-tape-02b-meaning-revealed'].map((img, i) => figure(img, 'en', ['A page the AI added a table and a drawing to', 'A Chinese tracing worksheet with stroke order', 'Vocabulary under cover tape, one peeled'][i], up, true)).join('')}</div>
${cta('en', 'home')}
<section><h2>Features</h2><ul class="features">${FEATURES.map((f) => `<li><a href="${up}${pathOf(f, 'en')}">${esc(f.en.name)}</a><span>${esc(f.en.answer.split('. ')[0].replace(/\.$/, ''))}.</span></li>`).join('')}</ul><p><a href="${up}${t.list}">All features, with what is free and what needs a plan</a></p></section>
${plans('en')}
${faqs('en', EN_FAQ)}
<section><h2>Support</h2><p>Found a bug or have a question? Write to <a href="mailto:congminh090800@gmail.com">congminh090800@gmail.com</a>.</p></section>`,
  });
}

const out = [englishHome(), ...LANGS.flatMap((l) => [listPage(l), ...FEATURES.map((f) => featurePage(f, l))])];
for (const dir of ['tinh-nang', 'en']) rmSync(join(ROOT, dir), { recursive: true, force: true });
for (const { path, html } of out) {
  mkdirSync(join(ROOT, path), { recursive: true });
  writeFileSync(join(ROOT, path, 'index.html'), html);
}

// The Vietnamese home page's feature list.
const MARK = /<!-- features:start[^>]*-->[\s\S]*?<!-- features:end -->/;
const homeFile = join(ROOT, 'index.html');
const home = readFileSync(homeFile, 'utf8');
if (!MARK.test(home)) throw new Error('index.html has no features:start … features:end block');
const CHARS_MARK = /<!-- chars:start[^>]*-->[\s\S]*?<!-- chars:end -->/;
if (!CHARS_MARK.test(home)) throw new Error('index.html has no chars:start … chars:end block');
const newHome = home.replace(CHARS_MARK, () => `<!-- chars:start (written by scripts/build-features.mjs) -->
${charLinks('', 40)}
<!-- chars:end -->`).replace(MARK, () => `<!-- features:start (written by scripts/build-features.mjs) -->
<h2>Tính năng</h2>
<ul>${FEATURES.map((f) => `<li><a href="${pathOf(f, 'vi')}">${esc(f.vi.name)}</a>: ${esc(f.vi.answer.split('. ')[0].replace(/\.$/, ''))}.</li>`).join('\n')}</ul>
<p><a href="${T.vi.list}">Tất cả tính năng, phần nào miễn phí, phần nào cần gói</a></p>
<p><a href="${esc(store('vi', 'home').ios)}">${T.vi.ios}</a> · <a href="${esc(store('vi', 'home').android)}">${T.vi.android}</a></p>
<!-- features:end -->`);
writeFileSync(homeFile, newHome);

// Sitemap: a page's date moves only when its HTML changes.
const datesFile = join(HERE, 'data', 'feature-dates.json');
const dates = existsSync(datesFile) ? JSON.parse(readFileSync(datesFile, 'utf8')) : {};
const today = new Date().toISOString().slice(0, 10);
const next = {};
for (const { path, html } of out) {
  const sha = createHash('sha1').update(html).digest('hex');
  next[path] = dates[path]?.sha === sha ? dates[path] : { sha, date: today };
}
writeFileSync(datesFile, `${JSON.stringify(next, null, 1)}\n`);
const mapFile = join(ROOT, 'sitemap.xml');
const kept = readFileSync(mapFile, 'utf8').split('\n').filter((line) => !/<loc>[^<]*\/practice-note-site\/(en|tinh-nang)\//.test(line));
const at = kept.findIndex((line) => line.startsWith('<url>')) + 1;
if (newHome !== home) {
  const i = kept.findIndex((line) => line.includes(`<loc>${SITE}</loc>`));
  kept[i] = kept[i].replace(/<lastmod>[^<]*/, `<lastmod>${today}`);
}
kept.splice(at, 0, ...out.map(({ path }) => `<url><loc>${SITE}${path}</loc><lastmod>${next[path].date}</lastmod></url>`));
writeFileSync(mapFile, kept.join('\n'));
// A small sitemap of these pages alone: Search Console reads it sooner than the one of 4,900 pages.
writeFileSync(join(ROOT, 'sitemap-features.xml'), ['<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ...kept.filter((line) => /\/practice-note-site\/(<|en\/|tinh-nang\/)/.test(line)), '</urlset>', ''].join('\n'));

const cardsFile = join(HERE, '.sources', 'cards.json');
if (existsSync(cardsFile)) {
  const rest = JSON.parse(readFileSync(cardsFile, 'utf8')).filter((c) => !c.file.startsWith('assets/og/features/'));
  writeFileSync(cardsFile, JSON.stringify([...rest, ...cards]));
}
for (const l of LANGS) for (const f of FEATURES) {
  if (f[l].desc.length > 175) console.log(`long description (${f[l].desc.length}): ${l} ${f.id}`);
  if (`web-${l}-${f.id}`.length > 30) throw new Error(`campaign name too long: ${f.id}`);
}
console.log(`${out.length} feature pages, ${cards.length} cards (draw them: scripts/render-cards.mjs)`);
