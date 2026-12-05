// Copies the non-TypeScript client files (HTML, CSS, vendored JS, fonts, licenses)
// into dist/client, next to the compiled JavaScript.
import { cpSync } from 'node:fs';

const COPIED = /\.(html|css|js|txt|woff2)$|LICENSE$/;

cpSync('client', 'dist/client', {
  recursive: true,
  filter: (src) => !src.endsWith('.ts') && !src.endsWith('tsconfig.json') && (!src.includes('.') || COPIED.test(src)),
});
