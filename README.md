# ui5-universal

Universal (SSR + hydration) rendering for OpenUI5 — no framework fork, no
patches. Stock OpenUI5 adopts server-rendered DOM through its own reconciler
(`sap/ui/core/Patcher`) when the first render is entered at the framework's
*re-render* state instead of its *initial* state.

Verified against OpenUI5 1.148 (latest LTS; originally derived and equally verified on 1.120), headless and in real Chrome: full
master-detail component tree — Component, XMLViews, router target, SplitApp,
bound List — adopts **48/48 nodes with DOM identity preserved**, stale server
content is reconciled in place, and interactions run against adopted nodes.

## Workspace

| package                                    | what it is |
| ------------------------------------------ | ---------- |
| `packages/hydration` (`@ui5-universal/hydration`) | UI5 library `ui5.universal`. `HydrationSupport` — drop-in `ComponentSupport` replacement that hydrates SSR DOM and degrades to CSR; `ModelSnapshot` — reads inlined model data. Manifest-driven config under the custom `"ui5.universal"` namespace. |
| `packages/renderer` (`@ui5-universal/renderer`)   | happy-dom snapshot engine: boots the real app page, waits for settledness, splices snapshot + model data into the pristine template. Ships happy-dom shims (applied via `beforeContentCallback` — app HTML stays pristine) and a CLI. |
| `packages/tooling` (`ui5-tooling-ssr`)            | UI5 tooling extension: build task (emits `*.ssr.html` into the build output) + dev-server middleware (renders `*.ssr.html` on the fly against the live dev server). |
| `packages/server` (`@ui5-universal/server`)       | Per-request SSR: bounded-concurrency render queue, keyed TTL cache, express-compatible handler, demo CLI. |
| `packages/verifier` (`@ui5-universal/verifier`)   | CI guardrail: asserts the node-identity oracle report (`adoption N/N`) with exit codes. |
| `examples/masterdetail`                           | Yeoman-style TypeScript app (SplitApp master-detail) consuming all of the above. |

## Quickstart

```sh
npm install
npm run e2e          # build everything, render the example, verify 48/48 adoption
npm run serve:example  # per-request SSR demo on http://localhost:3000
```

The example's `ui5 build` runs the SSR task itself — `dist/index.ssr.html`
is a self-contained hydratable page: instant first paint from static HTML,
then stock OpenUI5 boots and adopts the DOM in place.

## How it works — the six load-bearing pieces

1. **Door-B forge** (`HydrationSupport`): join the UIArea with invalidation
   suppressed, set `bOutput = true` (claiming the SSR DOM — `getDomRef()` is
   just `document.getElementById`), invalidate the ComponentContainer alone.
   `UIArea.rerenderControl` then renders it in place via the Patcher;
   descendants are reached recursively; all lifecycle hooks run client-side.
2. **Explicit ids** for component and container — declarative
   `ComponentSupport` mints timestamp uids, which are nondeterministic
   across server/client runs.
3. **Quiescence before mount**: the async tree (root view, router targets,
   binding clones) must exist before the single adoption pass; while nothing
   is in a UIArea, waiting is free. Configured per app via
   `"ui5.universal".waitFor` + an Element-registry stability heuristic.
4. **ID cloaking** (renderer): snapshot ships with `id` → `data-ssr-id`,
   making it unreachable during boot — defeats spontaneous pre-mount renders
   (e.g. ListBase re-rendering on a boot-time binding update through a
   temporary RenderManager, whose `Patcher.close` would evict snapshot
   items). De-cloaked immediately before the forge.
5. **XMLView preserve shadow** (during the adoption pass only):
   `XMLView.onBeforeRendering` force-preserves existing view DOM and would
   evict the snapshot subtree at every view boundary; it is instance-shadowed
   with plain `View` behavior for that single pass.
6. **Model snapshot inlining**: the renderer serializes configured models
   into the page; `ModelSnapshot.read()` feeds them to the client's models so
   the first render reproduces the server's exactly. Markup alone is not a
   sufficient statistic for hydration — markup + model is.

Renderer-tier gradient (all stock framework behavior): apiVersion 4
subtrees adopt verbatim, apiVersion 2 patch in place with hooks,
apiVersion 1 fall back to string rendering — degraded, never broken.

## Known limits / next steps

- happy-dom has no layout engine: measurement-dependent controls
  (OverflowToolbar, truncating Text, tables) misrender server-side.
- Event dead-zone between first paint and hydration (capture/replay TBD).
- Growing lists (`GrowingEnablement`) untested; `sap.ui.core.HTML` and other
  preserve-contract controls need a denylist study.
- Warm-instance render pool (pre-booted framework, per-request data
  injection) for low-latency personalized SSR.
- Environment matrix (viewport × theme × locale × density) as cache keys —
  happy-dom `Browser` settings express the whole space.

## Provenance

Consolidated from the research PoC on branch
`worktree-poc-happy-dom-hydration` (see its `poc/README.md` for the full
mechanism derivation, adversary log, and diagnostic tooling). Key UI5
internals verified at 1.120.x: `RenderManager.renderControl` interface
selection, `UIArea.rerender`/`rerenderControl` preserve semantics,
`Patcher` alignment, `XMLViewRenderer` preserve dance.
