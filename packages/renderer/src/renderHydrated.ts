import { readFile } from 'node:fs/promises';
import { buildHydratedHtml } from './postprocess.js';
import { renderPage, type RenderPageOptions } from './renderPage.js';

export interface RenderHydratedOptions extends RenderPageOptions {
    /**
     * Pristine template HTML. When omitted: read from `${dir}/${page}` in
     * file mode, or fetched from `${origin}/${page}` in URL mode.
     */
    template?: string;
}

/**
 * One-call SSR: CSR-render the page in happy-dom, then splice the settled
 * snapshot + model data into the pristine template. The result is a
 * self-contained hydratable HTML document.
 */
export async function renderHydrated(options: RenderHydratedOptions): Promise<string> {
    let template = options.template;
    if (template === undefined) {
        if (options.dir) {
            template = await readFile(`${options.dir}/${options.page}`, 'utf8');
        } else {
            const response = await fetch(`${options.origin}/${options.page}`);
            if (!response.ok) throw new Error(`fetching template failed: HTTP ${response.status}`);
            template = await response.text();
        }
    }
    const { snapshot, modelsJson } = await renderPage(options);
    return buildHydratedHtml({ template, snapshot, modelsJson });
}
