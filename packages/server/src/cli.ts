#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { createSsrHandler } from './index.js';

/**
 * Demo server: SSR at "/", static files elsewhere.
 * ui5-universal-serve --dir <dist> --page index.html --port 3000
 */

function arg(name: string, fallback: string): string {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const dir = resolve(arg('dir', '.'));
const page = arg('page', 'index.html');
const port = Number(arg('port', '3000'));

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.properties': 'text/plain',
};

const ssr = createSsrHandler({ dir, page });

createServer(async (req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]));
    if (path === '/' || path === `/${page}`) {
        await ssr(req, res);
        return;
    }
    const file = join(dir, path);
    if (!file.startsWith(dir)) {
        res.statusCode = 403;
        res.end();
        return;
    }
    try {
        const body = await readFile(file);
        res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.end(body);
    } catch {
        res.statusCode = 404;
        res.end('not found');
    }
}).listen(port, () => {
    console.log(`SSR demo server on http://localhost:${port}  (SSR at "/", static elsewhere)`);
});
