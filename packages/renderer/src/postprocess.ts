/**
 * Snapshot post-processing — every transformation is load-bearing:
 *
 *  - strip the splice marker comment duplicated into the live DOM;
 *  - strip `data-sap-ui-preserve` markers: with them present,
 *    XMLView.onBeforeRendering moves the snapshot subtree into
 *    #sap-ui-preserve mid-pass and the Patcher loses alignment at every
 *    view boundary (renderers re-emit the marker during hydration);
 *  - cloak ids (`id` -> `data-ssr-id`): UI5 keeps no DOM pointers — every
 *    getDomRef() is a document.getElementById — so cloaked snapshot DOM is
 *    unreachable during boot. This defeats spontaneous pre-mount renders
 *    (e.g. ListBase re-rendering on a boot-time binding update through a
 *    temporary RenderManager) that would otherwise evict snapshot nodes.
 *    The hydration runtime de-cloaks immediately before the forge.
 */

export const SSR_MARKER = '<!--ui5-universal:ssr-->';

export function cleanSnapshot(rawSnapshot: string): string {
    return rawSnapshot
        .replace(SSR_MARKER, '')
        .replace(/\s*data-sap-ui-preserve="[^"]*"/g, '')
        .replace(/ id="/g, ' data-ssr-id="');
}

export interface BuildOptions {
    template: string;
    snapshot: string;
    modelsJson?: string | null;
    /** Libraries whose theme CSS is linked in <head> (styled first paint). */
    cssLibs?: string[];
}

/**
 * Derives theme CSS links from the bootstrap script tag so the SSR markup
 * paints styled long before the framework arrives. Without this, LCP is
 * dominated by the late styled repaint once the framework loads its CSS.
 */
function themeCssLinks(template: string, cssLibs: string[]): string {
    const src = template.match(/id="sap-ui-bootstrap"[^>]*\bsrc="([^"]+)\/sap-ui-core\.js"/s)?.[1];
    const theme = template.match(/data-sap-ui-theme="([^"]+)"/)?.[1];
    if (!src || !theme) return '';
    return cssLibs
        .map(
            (lib) =>
                `<link rel="stylesheet" id="sap-ui-theme-${lib}" href="${src}/${lib.replace(/\./g, '/')}/themes/${theme}/library.css">`,
        )
        .join('\n');
}

/** Splices a cleaned snapshot (and optional model data) into a pristine template. */
export function buildHydratedHtml({ template, snapshot, modelsJson, cssLibs }: BuildOptions): string {
    if (!template.includes(SSR_MARKER)) {
        throw new Error(`template does not contain the ${SSR_MARKER} marker`);
    }
    let html = template.replace(SSR_MARKER, cleanSnapshot(snapshot));
    const links = themeCssLinks(template, cssLibs ?? ['sap.ui.core', 'sap.m']);
    if (links) {
        html = html.replace('<script', `${links}\n<script`);
    }
    if (modelsJson && modelsJson.trim() && modelsJson.trim() !== '{}') {
        html = html.replace(
            '</body>',
            `<script type="application/json" id="ui5-universal-models">${modelsJson}</script>\n</body>`,
        );
    }
    return html;
}
