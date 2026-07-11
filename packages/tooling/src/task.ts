import { renderHydrated } from '@ui5-universal/renderer';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * UI5 build task: renders configured pages inside happy-dom against the
 * (materialized) build output and writes hydratable `*.ssr.html` variants
 * back into the workspace.
 *
 * ui5.yaml of the consuming application:
 * ```yaml
 * builder:
 *   customTasks:
 *     - name: ui5-tooling-ssr-task
 *       afterTask: generateComponentPreload
 *       configuration:
 *         pages:
 *           - page: index.html
 *             out: index.ssr.html
 * ```
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

interface PageConfig {
    page: string;
    out?: string;
    /** Optional hash route, e.g. "#/employee/2" — one snapshot per route. */
    hash?: string;
}

interface TaskParameters {
    workspace: any;
    dependencies: any;
    taskUtil: any;
    options: {
        projectName: string;
        projectNamespace?: string;
        configuration?: { pages?: PageConfig[]; viewport?: { width: number; height: number } };
    };
    log: any;
}

/** Materializes a @ui5/fs reader to disk, translating virtual paths to dist layout. */
async function materialize(reader: any, targetDir: string, stripPrefix: string): Promise<void> {
    const resources = await reader.byGlob('/**/*');
    for (const resource of resources) {
        let path: string = resource.getPath();
        if (stripPrefix && path.startsWith(stripPrefix)) {
            path = path.slice(stripPrefix.length);
        }
        const filePath = join(targetDir, path);
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, await resource.getBuffer());
    }
}

export default async function ({ workspace, dependencies, taskUtil, options, log }: TaskParameters): Promise<void> {
    const pages = options.configuration?.pages ?? [{ page: 'index.html' }];
    const namespace = options.projectNamespace ? `/resources/${options.projectNamespace}` : '';

    const stagingDir = await mkdtemp(join(tmpdir(), 'ui5-ssr-'));
    try {
        // application resources land flat (dist layout), dependency
        // resources keep their /resources/... paths
        await materialize(workspace, stagingDir, namespace);
        await materialize(dependencies, stagingDir, '');

        for (const { page, out, hash } of pages) {
            const outName = out ?? page.replace(/\.html$/, '.ssr.html');
            log?.info?.(`rendering ${page}${hash ?? ''} -> ${outName}`);
            const html = await renderHydrated({
                dir: stagingDir,
                page,
                hash,
                viewport: options.configuration?.viewport
                    ? { ...options.configuration.viewport, devicePixelRatio: 1 }
                    : undefined,
            });
            await workspace.write(
                taskUtil.resourceFactory.createResource({
                    path: `${namespace}/${outName}`,
                    string: html,
                }),
            );
        }
    } finally {
        await rm(stagingDir, { recursive: true, force: true });
    }
}

/** Dependencies are needed in full: the page loads library resources (ui5/universal). */
export async function determineRequiredDependencies({
    availableDependencies,
}: {
    availableDependencies: Set<string>;
}): Promise<Set<string>> {
    return availableDependencies;
}
