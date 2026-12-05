// Writes a gzip copy (file.gz) next to every JS, JSON, CSS and text file in the given folders,
// once while the Docker image is built (DESIGN.md 12.6). The server sends these to browsers that
// accept gzip, so it never spends CPU on compression. Usage: node scripts/compress.mjs dist assets
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const COMPRESSIBLE = /\.(js|json|css|txt)$/;
let files = 0;
let before = 0;
let after = 0;

for (const root of process.argv.slice(2)) {
  for (const rel of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    const file = join(root, rel);
    if (!COMPRESSIBLE.test(file) || !statSync(file).isFile()) continue;
    const data = readFileSync(file);
    const gz = gzipSync(data, { level: 9 });
    if (gz.length >= data.length) continue; // tiny files: not worth it
    writeFileSync(`${file}.gz`, gz);
    files++;
    before += data.length;
    after += gz.length;
  }
}
console.log(`Compressed ${files} files: ${(before / 1024).toFixed(0)} KB -> ${(after / 1024).toFixed(0)} KB`);
