#!/usr/bin/env node
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renderHydrated } from './renderHydrated.js';

/**
 * ui5-universal-render --dir <dist> --page index.html --out index.ssr.html
 */

function arg(name: string, fallback?: string): string {
    const i = process.argv.indexOf(`--${name}`);
    if (i > -1 && process.argv[i + 1]) return process.argv[i + 1];
    if (fallback !== undefined) return fallback;
    console.error(`missing required argument --${name}`);
    process.exit(2);
}

const dir = arg('dir');
const page = arg('page', 'index.html');
const hash = arg('hash', '');
const out = arg('out', page.replace(/\.html$/, '.ssr.html'));

console.log(`→ rendering ${dir}/${page}${hash} …`);
const html = await renderHydrated({
    dir,
    page,
    hash: hash || undefined,
    onConsole: (line) => process.env.DEBUG && console.log(`[vdom] ${line}`),
});
await writeFile(join(dir, out), html, 'utf8');
console.log(`✓ wrote ${join(dir, out)}`);
