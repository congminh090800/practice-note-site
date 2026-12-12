#!/usr/bin/env node
// Downloads the pinned source data listed in scripts/sources.json into scripts/.sources/ (or the
// folder given with --dir), checks each file's sha256 and unpacks archives into their own folder.
// Files already there with the right checksum are kept. Needs Node 18+, unzip and tar.
//
//   node scripts/fetch-sources.mjs              fetch what is missing
//   node scripts/fetch-sources.mjs --print-sha  print the checksums (to pin a new version)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const dirFlag = args.indexOf('--dir');
const DIR = dirFlag >= 0 ? args[dirFlag + 1] : join(HERE, '.sources');
const printSha = args.includes('--print-sha');
const { sources } = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8'));

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

mkdirSync(DIR, { recursive: true });
let failed = false;
for (const source of sources) {
  const path = join(DIR, source.file);
  let data = existsSync(path) ? readFileSync(path) : null;
  if (!data || (source.sha256 && sha256(data) !== source.sha256)) {
    process.stdout.write(`fetching ${source.name} … `);
    const response = await fetch(source.url);
    if (!response.ok) {
      console.log(`HTTP ${response.status}`);
      failed = true;
      continue;
    }
    data = Buffer.from(await response.arrayBuffer());
    writeFileSync(path, data);
    console.log(`${(data.length / 1e6).toFixed(1)} MB`);
  }
  const sum = sha256(data);
  if (printSha) console.log(`${source.name} ${sum}`);
  if (source.sha256 && sum !== source.sha256) {
    console.error(`${source.name}: sha256 ${sum}, expected ${source.sha256}`);
    failed = true;
    continue;
  }
  if (source.unpack) {
    const target = join(DIR, source.unpack);
    const stamp = join(target, '.unpacked');
    if (existsSync(stamp) && readFileSync(stamp, 'utf8') === sum) continue;
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    if (source.file.endsWith('.zip')) execFileSync('unzip', ['-q', '-o', path, '-d', target]);
    else execFileSync('tar', ['-xzf', path, '-C', target]);
    writeFileSync(stamp, sum);
  }
}
if (failed) process.exit(1);
console.log(`sources ready in ${DIR}`);
