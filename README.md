# Practice Note

Trang hỗ trợ và chính sách quyền riêng tư của app Practice Note.

Liên hệ: congminh090800@gmail.com

## Trang thứ tự nét (chữ Hán HSK, kanji JLPT)

`chu-han/`, `kanji/`, `thu-tu-net/`, `nguon-du-lieu/`, `sitemap.xml` and `robots.txt` are generated:
don't edit them by hand. One page per character of HSK 2.0 levels 1–6 (`chu-han/<chữ>/`) and per
JLPT kanji N5–N1 (`kanji/<chữ>/`), an index per level (`chu-han/hsk-1/` … `kanji/n1/`), two section
pages, a hub (`thu-tu-net/`) and the credits page. `assets/chars.css` and `assets/strokes.js` (the
stroke animation, no library) are hand-written and shared by all of them.

Rebuild (Node 18+, `unzip` and `tar`; no npm packages):

```bash
node scripts/fetch-sources.mjs                  # pinned data into scripts/.sources/ (not committed), sha256-checked
node scripts/build-characters.mjs               # rewrites the generated folders, sitemap.xml, robots.txt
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
- `.nojekyll` makes GitHub Pages publish the files as they are, without a Jekyll build.
