import { renderHydrated } from '@ui5-universal/renderer';

/**
 * UI5 dev-server middleware: requests for `*.ssr.html` are answered by
 * rendering the corresponding `*.html` page on the fly — against the live
 * dev server itself (happy-dom fetches over real HTTP), so transpilation
 * and all other middlewares apply.
 *
 * ui5.yaml of the consuming application:
 * ```yaml
 * server:
 *   customMiddleware:
 *     - name: ui5-tooling-ssr-middleware
 *       afterMiddleware: compression
 *       configuration:
 *         port: 8080      # the dev server's own port
 *         cacheTtlMs: 5000
 * ```
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

interface MiddlewareParameters {
    options: { configuration?: { port?: number; cacheTtlMs?: number } };
    log: any;
}

export default function ({ options, log }: MiddlewareParameters) {
    const port = options.configuration?.port ?? 8080;
    const ttl = options.configuration?.cacheTtlMs ?? 5_000;
    const cache = new Map<string, { html: string; at: number }>();

    return async (req: any, res: any, next: any) => {
        const path: string = (req.path ?? req.url ?? '').split('?')[0];
        if (!path.endsWith('.ssr.html')) return next();

        const sourcePage = path.replace(/\.ssr\.html$/, '.html').replace(/^\//, '');
        const cached = cache.get(sourcePage);
        try {
            let html: string;
            if (cached && Date.now() - cached.at < ttl) {
                html = cached.html;
            } else {
                log?.info?.(`SSR-rendering /${sourcePage} …`);
                html = await renderHydrated({ origin: `http://localhost:${port}`, page: sourcePage });
                cache.set(sourcePage, { html, at: Date.now() });
            }
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(html);
        } catch (error) {
            log?.error?.(`SSR render failed: ${(error as Error).message}`);
            next(error);
        }
    };
}
