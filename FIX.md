# FIX.md — from three stalled experiments to a working `fix26`

This branch (`fix26`, orphan) consolidates and completes the SSR/hydration
research started in 2024 on three branches of this repository. This document
records what each branch contained, why it stalled, what `fix26` inherited
from it, and what had to be invented because it existed nowhere.

---

## Initial state of the three earlier branches

### `master` (May–Jun 2024, `2d424d6` → `06e38f7`)

**Contained:**
- `app/` — a `generator-ui5-ts-app` scaffold (OpenUI5 1.120.11, TypeScript)
  with a hand-edited, committed `app/dist/index.html`: pre-rendered markup
  for a `sap.m.Page` + buttons placed in a `#sap-ui-ssr` *side* div.
- `app/webapp/Component.ts` — a monkey-patch of
  `ElementMetadata.prototype.getRenderer` for `SSR_CONTROLS = ['sap.m.Page']`:
  if `#sap-ui-ssr #<id>` existed, inject it via `rm.unsafeHtml` and remove it
  `onAfterRendering`.
- `app/webapp/modules/ssr/Button.ts` — a Button subclass whose renderer used
  `RenderManager.findPreservedContent` (the "preserve-parse" PoC),
  piggybacking UI5's legacy preserve mechanism.
- `srv/src/vdom.ts` — jsdom booting real UI5 from the CDN, a `matchMedia`
  polyfill, and `window.ssr(factory)`: the control factory was **stringified
  and eval'd** inside the vdom, output cached by function source text.

**Why it stalled:** string-substitution "hydration" is unsound — lifecycle
hooks are state transitions that never ran for injected DOM (`core.HTML`
being the notorious case); the side-div placement is unreachable by any
framework adoption path; `String(closure)` loses captured environments;
jsdom wasn't even in `srv/package.json`, and the server never wired SSR
into the request path.

**`fix26` took:** the problem statement itself; the vdom-boot-in-Node
architecture; the theme-CSS-links-in-head trick (present in the committed
dist); firsthand knowledge that the preserve mechanism exists and is a
trap, not a solution.

### `feature/monorepo` (Jun 2024, `97d86a4`)

**Contained:**
- An Nx-style monorepo (`package/{core,lib,middleware,task}`) with a UI5
  library skeleton (`com.github.dfenerski.ui5_state`), plus an example app.
- `example/app/test.html` — a **full serialized document** snapshot: static
  area with InvisibleTexts, UIArea markers, `data-sap-ui-preserve`
  attributes, and a timestamp-based container uid (`id-1719321626458-6`).
- `example/app/sap-ui-core-dbg.js` — a **hand-patched framework loader**
  ("HACK: global export"; `Configuration.get` hardcoded for `sapUiOnInit`
  and `sapUiResourceRoots`).

**Why it stalled:** serializing an already-booted document mangles the
bootstrap (the core hack was a symptom, not a fix); timestamp uids are
nondeterministic across server/client runs; a binding was captured
unresolved (empty text span) — no settledness concept; and there was still
no client-side adoption mechanism — the snapshot was a full-page reload
experiment.

**`fix26` took:** the insight that snapshot DOM must sit at its *final*
position (not a side div); three lessons converted into design rules —
keep the bootstrap pristine (splice into a template, never serialize a
booted document), use explicit component/container ids, and define an
explicit settledness signal; and the UI5-library packaging idea
(`ui5_state` → the `ui5.universal` library).

### `experimental-1` (Sep 2024, `c3cb5ee`)

**Contained:**
- A simplified monorepo: `packages/core` with a `Renderer` hierarchy
  (`AppRenderer`/`ControlRenderer`/`PreRenderer` and a `RenderManager` that
  held one renderer per (device × os × browser) configuration), a
  `PolyfillRegistry` hand-emulating device classes (matchMedia, innerWidth/
  Height, devicePixelRatio, maxTouchPoints, platform, userAgent), and
  UA↔config translators.
- `packages/task` — a ui5-tooling build task (via `registerCleanupTask`)
  that rendered the built app in jsdom, spliced the result into
  `dist/index.html`, and injected theme CSS links.

**Why it stalled:** the task awaited a `ui5ViewRendered` event that **no
committed code ever dispatched** (the literal stopping point); output
regressed to the side-div shape; still jsdom, still no adoption mechanism —
prerendering only, with the closure-eval unsoundness inherited from master.

**`fix26` took:** the monorepo/workspace shape; the renderer-behind-an-
interface pattern; the environment-matrix idea (superseded wholesale by
happy-dom `Browser` settings: viewport, UA, touch points, color scheme,
virtual servers); ui5-tooling integration as a first-class deliverable
(the ad-hoc cleanup-task became a proper task materializing the virtual
workspace); and the quiescence-event idea, turned into a real contract
(`data-ssr-settled` + report/model script tags).

---

## What was missing everywhere — the net-new core of `fix26`

None of the three branches had a way for the *client* to take over
server-rendered DOM. Everything below was derived in the intermediate
research branch `worktree-poc-happy-dom-hydration` (see its `poc/README.md`
for the full derivation) and productized here:

1. **The adoption mechanism (Door-B forge).** Stock UI5 patches existing
   DOM (via `sap/ui/core/Patcher`) whenever a render pass starts on a
   control whose renderer is `apiVersion >= 2` and whose `getDomRef()` — a
   plain `document.getElementById` — finds a node outside the preserve
   area. `HydrationSupport` enters that path on first render: join the
   UIArea with invalidation suppressed, claim the snapshot via
   `bOutput = true`, invalidate the ComponentContainer alone →
   `UIArea.rerenderControl` → whole-tree in-place adoption, lifecycle hooks
   included. (What master's monkey-patches were groping for.)
2. **ID cloaking** (`id` → `data-ssr-id`, de-cloaked just before the
   forge) — defeats boot-time renders that would otherwise reach and evict
   snapshot DOM by id (ListBase re-rendering through a temporary
   RenderManager was the observed killer).
3. **XMLView preserve shadow** — `XMLView.onBeforeRendering` force-preserves
   view DOM and evicts snapshots at every view boundary; instance-shadowed
   for the single adoption pass. (The mechanism `master`'s Button PoC
   fought is now handled once, centrally.)
4. **Model snapshot inlining + `ModelSnapshot`** — markup alone is not a
   sufficient statistic; the client's first render must reproduce the
   server's. (The unresolved-binding artifact in `feature/monorepo`'s
   test.html was this problem surfacing.)
5. **The node-identity oracle and `@ui5-universal/verifier`** — heap-marker
   verdicts (adopted/lost/excluded) with CI exit codes; the e2e matrix
   (1.120/1.148) is the internals-drift canary.
6. **happy-dom instead of jsdom** — boots stock UI5 with zero in-page
   shims (two host-side shims applied via `beforeContentCallback`);
   replaces the entire hand-rolled PolyfillRegistry.
7. **Exclusion policy** (`exclude` by control type, `excludeSelectors` by
   CSS) for controls whose contracts can't hold across heaps
   (`core.HTML`, GrowingEnablement trigger infra).
8. **Graceful degradation everywhere:** no snapshot → plain CSR; unadoptable
   subtree → fresh render. The worst case is today's behavior.

## Result

One page serves as SSR input, hydration target, and CSR fallback. The
example (SplitApp master-detail, routes, hostile controls) adopts
**69/69 tagged nodes (5 excluded by policy)** on the default route and on a
deep link, verified headless and in real Chrome, on both 1.120 and 1.148.
Measured under Slow-4G/4×-CPU: **FCP/LCP 11.2 s → 2.0 s (5.7×)** at ~0.4 s
hydration overhead. See `README.md` for architecture and usage.
