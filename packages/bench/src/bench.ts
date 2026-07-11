import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from 'playwright';

/**
 * Lab measurement of the SSR payoff: loads the CSR page and the hydrated
 * SSR page in real Chromium under Lighthouse-style throttling ("Slow 4G"
 * network via CDP + 4x CPU), N cold-cache runs each, reports medians of:
 *
 *   FCP      first-contentful-paint
 *   LCP      largest-contentful-paint
 *   settled  hydration/CSR completion (data-ssr-settled attribute)
 *
 * Usage: node lib/bench.js --dir <dist> [--runs 5] [--port 4173]
 */

function arg(name: string, fallback: string): string {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const DIST = resolve(arg('dir', 'examples/masterdetail/dist'));
const RUNS = Number(arg('runs', '5'));
const PORT = Number(arg('port', '4173'));

const MIME: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.properties': 'text/plain',
};

function serveStatic(dir: string, port: number): Promise<Server> {
    return new Promise((resolvePromise) => {
        const server = createServer(async (req, res) => {
            const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]));
            const file = join(dir, path === '/' ? 'index.html' : path);
            try {
                const body = await readFile(file);
                res.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
                res.setHeader('Cache-Control', 'no-store');
                res.end(body);
            } catch {
                res.statusCode = 404;
                res.end();
            }
        });
        server.listen(port, () => resolvePromise(server));
    });
}

interface Sample {
    fcp: number;
    lcp: number;
    settled: number;
}

async function measureOnce(page: string): Promise<Sample> {
    const browser = await chromium.launch();
    try {
        const context = await browser.newContext();
        const tab = await context.newPage();

        // record LCP + settled-time from inside the page
        await tab.addInitScript(() => {
            const w = window as unknown as Record<string, unknown>;
            w.__lcp = 0;
            w.__lcpTrace = [];
            new PerformanceObserver((list) => {
                for (const entry of list.getEntries()) {
                    w.__lcp = entry.startTime;
                    const el = (entry as unknown as { element?: Element }).element;
                    (w.__lcpTrace as unknown[]).push(
                        `${Math.round(entry.startTime)}ms <${el?.tagName?.toLowerCase() ?? '?'} id="${el?.id ?? ''}" class="${(el?.className ?? '').toString().slice(0, 40)}">`,
                    );
                }
            }).observe({ type: 'largest-contentful-paint', buffered: true });
            // documentElement may not exist yet at init-script time; poll.
            const poll = setInterval(() => {
                if (
                    document.documentElement &&
                    document.documentElement.getAttribute('data-ssr-settled') === 'true'
                ) {
                    w.__settled = performance.now();
                    clearInterval(poll);
                }
            }, 50);
        });

        const cdp = await context.newCDPSession(tab);
        // Lighthouse "Slow 4G": 1.6 Mbps down, 750 kbps up, 150 ms RTT, 4x CPU
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 150,
            downloadThroughput: (1.6 * 1024 * 1024) / 8,
            uploadThroughput: (750 * 1024) / 8,
        });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

        await tab.goto(`http://localhost:${PORT}/${page}`, { waitUntil: 'commit' });
        await tab.waitForSelector('html[data-ssr-settled="true"]', { timeout: 120_000 });
        // let LCP finalize
        await tab.waitForTimeout(1_000);

        const sample = await tab.evaluate(() => {
            const w = window as unknown as Record<string, number>;
            const paint = performance
                .getEntriesByType('paint')
                .find((e) => e.name === 'first-contentful-paint');
            return {
                fcp: Math.round(paint?.startTime ?? 0),
                lcp: Math.round(w.__lcp ?? 0),
                settled: Math.round(w.__settled ?? 0),
                trace: (w as unknown as { __lcpTrace: string[] }).__lcpTrace,
            };
        });
        if (process.env.LCP_TRACE) {
            console.log('    LCP trace:\n      ' + sample.trace.join('\n      '));
        }
        return sample;
    } finally {
        await browser.close();
    }
}

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

const server = await serveStatic(DIST, PORT);
const pages = ['index.html', 'index.ssr.html'];
const results: Record<string, Sample[]> = {};

for (const page of pages) {
    results[page] = [];
    for (let i = 0; i < RUNS; i++) {
        const sample = await measureOnce(page);
        results[page].push(sample);
        console.log(
            `  ${page} run ${i + 1}/${RUNS}: FCP ${sample.fcp}ms  LCP ${sample.lcp}ms  settled ${sample.settled}ms`,
        );
    }
}
server.close();

console.log('\n=== medians (Slow 4G, 4x CPU, cold cache, n=' + RUNS + ') ===');
console.log('page             FCP      LCP      settled');
for (const page of pages) {
    const s = results[page];
    console.log(
        `${page.padEnd(16)} ${String(median(s.map((x) => x.fcp))).padEnd(8)} ` +
            `${String(median(s.map((x) => x.lcp))).padEnd(8)} ${median(s.map((x) => x.settled))}`,
    );
}
const fcpCsr = median(results['index.html'].map((x) => x.fcp));
const fcpSsr = median(results['index.ssr.html'].map((x) => x.fcp));
const lcpCsr = median(results['index.html'].map((x) => x.lcp));
const lcpSsr = median(results['index.ssr.html'].map((x) => x.lcp));
console.log(
    `\nSSR speedup: FCP ${(fcpCsr / fcpSsr).toFixed(1)}x faster, LCP ${(lcpCsr / lcpSsr).toFixed(1)}x faster`,
);
