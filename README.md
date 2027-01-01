# Practice Note

Trang hỗ trợ và chính sách quyền riêng tư của app Practice Note.

Liên hệ: congminh090800@gmail.com

## Trang thứ tự nét (chữ Hán HSK, kanji JLPT)

`chu-han/`, `kanji/`, `thu-tu-net/`, `nguon-du-lieu/`, `404.html`, `sitemap.xml`, `robots.txt`, the
`<head>` block of `index.html` (between `<!-- head:start -->` and `<!-- head:end -->`) and the sharing
cards in `assets/og/` are generated: don't edit them by hand. One page per character of HSK 2.0 levels 1–6 (`chu-han/<chữ>/`) and per
JLPT kanji N5–N1 (`kanji/<chữ>/`), an index per level (`chu-han/hsk-1/` … `kanji/n1/`), two section
pages, a hub (`thu-tu-net/`) and the credits page. `assets/chars.css` and `assets/strokes.js` (the
stroke animation, no library) are hand-written and shared by all of them.

Rebuild (Node 18+, `unzip` and `tar`; no npm packages):

```bash
node scripts/fetch-sources.mjs                  # pinned data into scripts/.sources/ (not committed), sha256-checked
node scripts/build-characters.mjs               # rewrites the generated folders, sitemap.xml, robots.txt
node --experimental-websocket scripts/render-cards.mjs   # draws the sharing cards that changed
```

- The characters and their lessons ("HSK 1 · Bài 14") come from the app's course files, copied into
  `scripts/data/` with their licences. After the app's courses change, refresh them with
  `node scripts/build-characters.mjs --courses ../free-note/Packages/PracticeNoteCore/Sources/Courses/Resources`.
- Every other source is pinned in `scripts/sources.json` (URL at a commit, release or Unicode
  version, plus sha256): Make Me a Hanzi, KanjiVG, Unihan, KANJIDIC2 and JMdict (jmdict-simplified
  JSON), Complete HSK Vocabulary. To move to a newer version, change the URL, empty its `sha256`,
  run `node scripts/fetch-sources.mjs --print-sha` and pin the new sum.
- The site's address is `SITE` at the top of `scripts/build-characters.mjs` (canonical URLs, Open
  Graph, sitemap). Links between pages are relative, so a custom domain is that line and a rebuild.
- Sharing cards: every page has an `og:image` / `twitter:image`, a 1200x630 PNG in `assets/og/`: one
  per character (`assets/og/chu-han/u5b66.png` for 学: the numbered strokes, readings, level), one per
  level (`hsk-1.png` … `n1.png`), the two sections, the hub (`thu-tu-net.png`, also used by the credits
  page) and the home page (`home.png`, also used by 404.html). The build writes their specs to
  `scripts/.sources/cards.json`; `scripts/render-cards.mjs` draws them with headless Chrome from
  `scripts/cards/card.html` and squeezes each to a 32-colour PNG with ImageMagick (`magick`), about
  23 KB, so all 4,858 come to about 115 MB. `scripts/cards/rendered.json` keeps a hash per card, so
  only cards whose spec changed are drawn again; a change to `card.html` or the icon redraws all of
  them (and adds another ~115 MB to git history), so change the design rarely.
- Head of every page: title, description, canonical, Open Graph (`og:image` with size, type and alt;
  `og:locale` vi_VN), Twitter card, icons (`assets/icons/`, from the app icon), `theme-color`,
  `manifest.webmanifest`, the Safari Smart App Banner (`apple-itunes-app`), and JSON-LD:
  `BreadcrumbList` on generated pages, `WebSite` + `MobileApplication` on the home page (store facts
  only: no price or rating). The sitemap's `lastmod` moves only when a page's HTML changes.
- `.nojekyll` makes GitHub Pages publish the files as they are, without a Jekyll build.

## Trang tính năng (Việt, Anh)

`tinh-nang/`, `en/`, `assets/og/features/` and the block between `<!-- features:start -->` and `<!-- features:end -->` in
`index.html` are generated from `scripts/data/features.mjs` (every feature: what it does, steps, platforms,
cost, limits, questions) by `scripts/build-features.mjs`. Edit the content there, never the pages.

```bash
node scripts/build-characters.mjs                # first: it writes sitemap.xml and the card list anew
node scripts/build-features.mjs                  # add --shots ~/Movies/PracticeNote-AI-kit to redo the screenshots
node --experimental-websocket scripts/render-cards.mjs
```

- When a new iOS version is live, set `IOS_LIVE` in `scripts/data/features.mjs` (text for 1.5.0 waits on it) and rebuild.
- Claims are checked against the apps: no superlatives, no prices, and what a platform lacks is said.
- `scripts/data/feature-dates.json` keeps each page's hash and date, so `lastmod` moves only when the page changes.
- Links carry `ct=web-<lang>-<feature>` (App Store) and the same `utm_campaign` (Google Play).
- The stroke-order links on the home page (between `<!-- chars:start -->` and `<!-- chars:end -->`) and on the Vietnamese
  worksheet, stroke-check and course pages come from the HSK 1 and N5 level pages; how many per page is `CHAR_LINKS`.
- `sitemap-features.xml` lists only the home and feature pages; both sitemaps are submitted in Search Console.
