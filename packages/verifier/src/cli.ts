#!/usr/bin/env node
import { verify } from './index.js';

/**
 * ui5-universal-verify --dir <dist> --page index.ssr.html [--expect-hydrated]
 * Exit code 0 on success, 1 on failed expectations — CI-ready.
 */

function arg(name: string, fallback?: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
        ? process.argv[i + 1]
        : fallback;
}

const dir = arg('dir');
const page = arg('page', 'index.ssr.html') as string;
const hash = arg('hash');
const expectHydrated = process.argv.includes('--expect-hydrated');

if (!dir) {
    console.error('usage: ui5-universal-verify --dir <dist> --page <page> [--expect-hydrated]');
    process.exit(2);
}

console.log(`→ verifying ${dir}/${page}${hash ?? ''} …`);
const { ok, report, problems } = await verify({ dir, page, hash, expectHydrated });

if (report) {
    const excluded = (report as { excluded?: number }).excluded;
    console.log(
        `  mode: ${report.mode}, adoption: ${report.adopted}/${report.total}` +
            (excluded ? `, excluded: ${excluded}` : ''),
    );
    if (report.lost.length) console.log(`  lost: ${report.lost.join(', ')}`);
}
problems.forEach((p) => console.error(`✗ ${p}`));
console.log(ok ? `✓ ${page}: OK` : `✗ ${page}: FAILED`);
process.exit(ok ? 0 : 1);
