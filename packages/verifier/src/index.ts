import { renderPage, type HydrationReport, type RenderPageOptions } from '@ui5-universal/renderer';

/**
 * CI guardrail. Loads a page in happy-dom and reads the hydration
 * runtime's oracle report (DOM node identity — markers survive in-place
 * patching, never replacement). In CI this is effectively a bisimulation
 * check per framework/control-library version: "server-rendered + hydrated"
 * must be indistinguishable from "client-rendered" at the DOM level.
 */

export interface VerifyOptions extends RenderPageOptions {
    /** Fail unless mode is "hydrate" and every tagged node was adopted. */
    expectHydrated?: boolean;
}

export interface VerifyResult {
    ok: boolean;
    report: HydrationReport | null;
    problems: string[];
}

export async function verify(options: VerifyOptions): Promise<VerifyResult> {
    const { report } = await renderPage(options);
    const problems: string[] = [];

    if (!report) {
        problems.push('no ui5-universal-report found — is the page using HydrationSupport?');
    } else if (options.expectHydrated) {
        if (report.mode !== 'hydrate') {
            problems.push(`expected mode "hydrate", got "${report.mode}" (no SSR snapshot in page?)`);
        }
        if (report.adopted !== report.total || report.total === 0) {
            problems.push(
                `adoption incomplete: ${report.adopted}/${report.total}` +
                    (report.lost.length ? `; lost: ${report.lost.slice(0, 8).join(', ')}` : ''),
            );
        }
    }

    return { ok: problems.length === 0, report, problems };
}
