import { renderHydrated } from '@ui5-universal/renderer';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Per-request SSR building blocks. Express-compatible without depending on
 * express (the handler is a plain (req, res, next?) function).
 *
 * Economics note: each render boots OpenUI5 inside a fresh happy-dom
 * (seconds). The pool below bounds concurrency and the cache absorbs
 * repeats per cache key. A warm-instance pool (pre-booted framework,
 * per-request data injection + reset) is the known optimization for true
 * per-request personalization — deliberately not implemented yet: it
 * requires the reset dance around UI5's singleton Core and global ID
 * counters, and cache-keyed rendering covers the common cases first.
 */

export interface SsrHandlerOptions {
    /** Directory with the built application (dist). */
    dir: string;
    /** Page to render when the request path is "/" (default "index.html"). */
    page?: string;
    /** Cache key derivation; return null to bypass SSR for this request. */
    cacheKey?: (req: IncomingMessage) => string | null;
    cacheTtlMs?: number;
    /** Max concurrent happy-dom renders (default 2). */
    concurrency?: number;
    viewport?: { width: number; height: number; devicePixelRatio?: number };
}

interface CacheEntry {
    html: string;
    at: number;
}

/** Bounded-concurrency job queue (FIFO). */
class RenderQueue {
    private active = 0;
    private readonly waiting: Array<() => void> = [];

    public constructor(private readonly limit: number) {}

    public async run<T>(job: () => Promise<T>): Promise<T> {
        if (this.active >= this.limit) {
            await new Promise<void>((resolve) => this.waiting.push(resolve));
        }
        this.active++;
        try {
            return await job();
        } finally {
            this.active--;
            this.waiting.shift()?.();
        }
    }
}

export function createSsrHandler(options: SsrHandlerOptions) {
    const page = options.page ?? 'index.html';
    const ttl = options.cacheTtlMs ?? 60_000;
    const cacheKeyFn = options.cacheKey ?? (() => 'default');
    const queue = new RenderQueue(options.concurrency ?? 2);
    const cache = new Map<string, CacheEntry>();
    const inflight = new Map<string, Promise<string>>();

    return async function ssrHandler(
        req: IncomingMessage,
        res: ServerResponse,
        next?: (error?: unknown) => void,
    ): Promise<void> {
        try {
            const key = cacheKeyFn(req);
            if (key === null) {
                next?.();
                return;
            }
            const cached = cache.get(key);
            let html: string;
            if (cached && Date.now() - cached.at < ttl) {
                html = cached.html;
            } else if (inflight.has(key)) {
                html = await (inflight.get(key) as Promise<string>);
            } else {
                const job = queue
                    .run(() => renderHydrated({ dir: options.dir, page, viewport: options.viewport }))
                    .then((result) => {
                        cache.set(key, { html: result, at: Date.now() });
                        inflight.delete(key);
                        return result;
                    })
                    .catch((error) => {
                        inflight.delete(key);
                        throw error;
                    });
                inflight.set(key, job);
                html = await job;
            }
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
        } catch (error) {
            if (next) next(error);
            else {
                res.statusCode = 500;
                res.end(`SSR failed: ${(error as Error).message}`);
            }
        }
    };
}
