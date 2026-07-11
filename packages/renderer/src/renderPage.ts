import { Browser } from 'happy-dom';
import { applyShims } from './shims.js';

/**
 * Boots an OpenUI5 page inside happy-dom and waits for the hydration
 * runtime (@ui5-universal/hydration) to signal settledness, then extracts
 * everything needed to assemble a hydrated page.
 *
 * Contracts with the hydration runtime:
 *  - settledness:      <html data-ssr-settled="true">
 *  - oracle report:    <script type="application/json" id="ui5-universal-report">
 *  - model snapshots:  <script type="application/json" id="ui5-universal-models">
 *  - component host:   [data-sap-ui-component] (snapshot = its innerHTML)
 */

export interface RenderPageOptions {
    /** Directory served via a happy-dom virtual server (file mode). */
    dir?: string;
    /** Real origin to fetch from (URL mode, e.g. a running dev server). */
    origin?: string;
    /** Page path, e.g. "index.html". */
    page: string;
    /**
     * Hash fragment appended when loading the page, e.g. "#/employee/2" —
     * the snapshot then captures that route's state. Note: hash-based
     * routes never reach the server, so per-route snapshots must be
     * selected by another key (file name, path, query) at serving time.
     */
    hash?: string;
    viewport?: { width: number; height: number; devicePixelRatio?: number };
    userAgent?: string;
    timeoutMs?: number;
    /** Called with vdom console lines (diagnostics). */
    onConsole?: (line: string) => void;
}

export interface RenderPageResult {
    /** innerHTML of the component host at settle time (raw, unprocessed). */
    snapshot: string;
    /** JSON string of the model snapshot map, or null. */
    modelsJson: string | null;
    /** Parsed oracle report, or null. */
    report: HydrationReport | null;
}

export interface HydrationReport {
    mode: 'hydrate' | 'csr';
    adopted: number;
    total: number;
    lost: string[];
    componentId: string;
    containerId: string;
}

const VIRTUAL_ORIGIN = 'http://ui5-universal.localhost';
const DEFAULT_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export async function renderPage(options: RenderPageOptions): Promise<RenderPageResult> {
    if (!options.dir && !options.origin) {
        throw new Error('renderPage requires either "dir" (virtual server) or "origin" (real URL)');
    }
    const origin = options.origin ?? VIRTUAL_ORIGIN;
    const timeoutMs = options.timeoutMs ?? 90_000;

    const browser = new Browser({
        settings: {
            navigator: { userAgent: options.userAgent ?? DEFAULT_UA },
            fetch: options.dir
                ? { virtualServers: [{ url: origin, directory: options.dir }] }
                : {},
            navigation: {
                // apply happy-dom compatibility shims to every fresh window
                // before any content is parsed — the app HTML stays pristine
                beforeContentCallback: (window: unknown) => applyShims(window),
            },
            // Note: no preventTimerLoops/maxIntervalIterations — those exist
            // to protect waitUntilComplete(), which this architecture never
            // uses (settledness is polled from the Node side). Culling timer
            // chains would break the hydration runtime's quiescence polling.
            timer: {
                maxTimeout: 5_000,
                maxIntervalTime: 2_000,
            },
        },
    });

    const page = browser.newPage();
    const viewport = options.viewport ?? { width: 1440, height: 900, devicePixelRatio: 1 };
    page.setViewport(viewport);

    const drain = (): void => {
        const logs = page.virtualConsolePrinter.readAsString();
        if (logs.trim() && options.onConsole) {
            for (const line of logs.trim().split('\n')) options.onConsole(line);
        }
    };

    try {
        await page.goto(`${origin}/${options.page}${options.hash ?? ''}`);

        const deadline = Date.now() + timeoutMs;
        let settled = false;
        while (Date.now() < deadline) {
            drain();
            if (page.mainFrame.document.documentElement.getAttribute('data-ssr-settled') === 'true') {
                settled = true;
                break;
            }
            await new Promise((r) => setTimeout(r, 250));
        }
        drain();
        if (!settled) {
            throw new Error(
                `page never signalled data-ssr-settled within ${timeoutMs / 1000}s — ` +
                    `body: ${page.mainFrame.document.body.outerHTML.slice(0, 2_000)}`,
            );
        }

        const doc = page.mainFrame.document;
        const host = doc.querySelector('[data-sap-ui-component]');
        if (!host) throw new Error('no [data-sap-ui-component] host element found');

        const reportEl = doc.getElementById('ui5-universal-report');
        const modelsEl = doc.getElementById('ui5-universal-models');

        return {
            snapshot: host.innerHTML,
            modelsJson: modelsEl?.textContent || null,
            report: reportEl?.textContent ? (JSON.parse(reportEl.textContent) as HydrationReport) : null,
        };
    } finally {
        await browser.close();
    }
}
