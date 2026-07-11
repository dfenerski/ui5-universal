import Component from "sap/ui/core/Component";
import ComponentContainer from "sap/ui/core/ComponentContainer";
import Core from "sap/ui/core/Core";
import ElementRegistry from "sap/ui/core/ElementRegistry";
import UIAreaRegistry from "sap/ui/core/UIAreaRegistry";
import View from "sap/ui/core/mvc/View";

/**
 * Drop-in replacement for `sap/ui/core/ComponentSupport` that hydrates
 * server-side rendered DOM instead of rendering from scratch.
 *
 * Bootstrap:
 * ```html
 * <script id="sap-ui-bootstrap" ...
 *     data-sap-ui-on-init="module:ui5/universal/HydrationSupport"></script>
 * ...
 * <div data-sap-ui-component data-name="my.app"
 *      data-component-id="appComponent"><!--ui5-universal:ssr--></div>
 * ```
 *
 * The SSR renderer replaces the marker comment with a snapshot whose ids
 * are cloaked as `data-ssr-id`. When no snapshot is present the module
 * degrades to plain component placement (CSR) — the same page is used for
 * server-side rendering and as the no-SSR fallback.
 *
 * Mechanism (empirically verified against OpenUI5 1.120 and 1.148, see repo README):
 * hydration enters the framework's own re-render state. `renderControl`
 * picks the DOM-based (Patcher) interface whenever the renderer has
 * `apiVersion >= 2` and `getDomRef()` — a plain `document.getElementById` —
 * finds a node outside the preserve area. The forge below makes the first
 * render of the ComponentContainer take exactly that path; descendants are
 * reached recursively with the DOM interface already active. Lifecycle
 * hooks all run on the client against the client's real environment.
 *
 * Manifest configuration (all optional), custom root namespace:
 * ```json
 * "ui5.universal": {
 *     "models":      ["data"],            // inlined into the SSR page, read back via ModelSnapshot
 *     "waitFor":     ["main--myControl"], // component-relative control ids required before mount
 *     "stableTicks": 3,                   // Element registry must be stable for N polls (quiescence)
 *     "timeoutMs":   30000
 * }
 * ```
 *
 * @namespace ui5.universal
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

interface HydrationConfig {
	models: string[];
	waitFor: string[];
	stableTicks: number;
	timeoutMs: number;
	exclude: string[];
	excludeSelectors: string[];
}

interface HydrationReport {
	mode: "hydrate" | "csr";
	adopted: number;
	total: number;
	lost: string[];
	excluded: number;
	componentId: string;
	containerId: string;
}

const POLL_MS = 100;

function normalizeConfig(raw: unknown): HydrationConfig {
	const config = (raw ?? {}) as Partial<HydrationConfig>;
	return {
		models: config.models ?? [],
		waitFor: config.waitFor ?? [],
		stableTicks: config.stableTicks ?? 3,
		timeoutMs: config.timeoutMs ?? 30_000,
		exclude: config.exclude ?? [],
		excludeSelectors: config.excludeSelectors ?? [],
	};
}

/**
 * Denylist for controls whose contracts are incompatible with adoption
 * (e.g. sap.ui.core.HTML: its content lives in DOM + heap of the *server*
 * run; the preserve contract cannot hold across heaps). Their snapshot
 * subtrees are removed pre-adoption so they render fresh — safe fallback —
 * and their tagged nodes leave the oracle's population.
 */
function applyExclusions(
	host: HTMLElement,
	tagged: Map<string, HTMLElement>,
	config: HydrationConfig,
): number {
	let excluded = 0;
	const strip = (node: Element): void => {
		node.querySelectorAll("[data-ssr-id]").forEach((child) => {
			if (tagged.delete(child.getAttribute("data-ssr-id") as string)) excluded++;
		});
		if (node.hasAttribute("data-ssr-id")) {
			if (tagged.delete(node.getAttribute("data-ssr-id") as string)) excluded++;
		}
		node.remove();
	};
	// by control type — covers instances that exist before mounting; controls
	// created lazily at render time need a selector-based exclusion instead
	for (const type of config.exclude) {
		for (const instance of ElementRegistry.filter((e: any) => e.isA(type)) as any[]) {
			const node = host.querySelector(`[data-ssr-id="${instance.getId()}"]`);
			if (node) strip(node);
		}
	}
	// by CSS selector against the (still cloaked) snapshot — e.g.
	// ".sapMGrowingListTrigger" for GrowingEnablement's churny trigger infra
	for (const selector of config.excludeSelectors) {
		host.querySelectorAll(selector).forEach(strip);
	}
	return excluded;
}

/**
 * Oracle stage 1: tag every (cloaked) snapshot node with a heap-only
 * marker. DOM node identity is the observable — markers survive in-place
 * patching, never node replacement.
 */
function tagSnapshotNodes(host: HTMLElement): Map<string, HTMLElement> {
	const tagged = new Map<string, HTMLElement>();
	host.querySelectorAll("[data-ssr-id]").forEach((node) => {
		const el = node as HTMLElement;
		(el as any).__ssrNode = true;
		tagged.set(el.getAttribute("data-ssr-id") as string, el);
	});
	return tagged;
}

/**
 * Quiescence: the whole async control tree (root view, router targets,
 * aggregation-binding clones) must exist BEFORE the adoption pass, because
 * the Patcher can only adopt what renders in that single pass. While the
 * component is not attached to any UIArea, invalidations render nothing —
 * waiting here is free.
 */
async function waitForQuiescence(componentId: string, config: HydrationConfig): Promise<void> {
	const deadline = Date.now() + config.timeoutMs;
	let lastSize = -1;
	let stable = 0;
	for (;;) {
		const waitedForPresent = config.waitFor.every(
			(suffix) => !!ElementRegistry.get(`${componentId}---${suffix}`),
		);
		const size = ElementRegistry.size;
		stable = size === lastSize ? stable + 1 : 0;
		lastSize = size;
		if (waitedForPresent && stable >= config.stableTicks) return;
		if (Date.now() > deadline) return; // proceed anyway; CSR-safe
		await new Promise((r) => setTimeout(r, POLL_MS));
	}
}

/** De-cloak the snapshot: restore real ids now that boot-time renders can no longer reach them. */
function decloak(host: HTMLElement): void {
	host.querySelectorAll("[data-ssr-id]").forEach((el) => {
		el.id = el.getAttribute("data-ssr-id") as string;
		el.removeAttribute("data-ssr-id");
	});
}

/**
 * `XMLView.onBeforeRendering` force-preserves existing view DOM
 * (`preserveContent(domRef, bPreserveRoot=true)` — no marker needed) and
 * the view renderer then evicts the snapshot subtree through its
 * temporary/dummy placeholder dance. Shadow it with the plain View
 * behavior for the single adoption pass; stock preservation re-engages
 * afterwards. Safe for views that do not embed raw HTML.
 */
function shadowXmlViewPreserve(): () => void {
	const views = ElementRegistry.filter((e: any) =>
		e.isA("sap.ui.core.mvc.XMLView"),
	) as any[];
	views.forEach((view) => {
		view.onBeforeRendering = function (...args: unknown[]) {
			(View.prototype as any).onBeforeRendering.apply(this, args);
		};
	});
	return () => views.forEach((view) => delete view.onBeforeRendering);
}

/**
 * The Door-B forge: enter the framework FSM at the control re-render
 * state. Join the UIArea without invalidating it (a full UIArea rendering
 * would preserve-away/remove predefined DOM), claim the SSR DOM as own
 * rendering output, then invalidate the container alone —
 * `UIArea.rerenderControl` renders it in place via the Patcher.
 */
function forge(host: HTMLElement, container: ComponentContainer): void {
	// Core.createUIArea is deprecated without a 1.x replacement for creating
	// a UIArea on an arbitrary DOM node; revisit for 2.x (candidates:
	// RenderManager.renderAndFlush, added in 1.147).
	Core.createUIArea(host.id);
	const uiArea = UIAreaRegistry.get(host.id) as any;
	uiArea.addAggregation("content", container, /* suppressInvalidate */ true);
	(container as any).bOutput = true;
	container.invalidate();
}

function emitReport(
	host: HTMLElement,
	tagged: Map<string, HTMLElement>,
	report: HydrationReport,
	component: Component,
	config: HydrationConfig,
): void {
	tagged.forEach((el, id) => {
		if (el.isConnected && host.contains(el)) {
			report.adopted++;
		} else {
			report.lost.push(id);
		}
	});
	report.total = tagged.size;

	const reportEl = document.createElement("script");
	reportEl.type = "application/json";
	reportEl.id = "ui5-universal-report";
	reportEl.textContent = JSON.stringify(report);
	document.body.appendChild(reportEl);

	// Serialize configured models so the SSR renderer can inline them —
	// the client's first render must reproduce the server's exactly.
	const models: Record<string, unknown> = {};
	for (const name of config.models) {
		const model = component.getModel(name) as { getData?: () => unknown } | undefined;
		if (model?.getData) models[name] = model.getData();
	}
	if (Object.keys(models).length > 0) {
		const modelsEl = document.createElement("script");
		modelsEl.type = "application/json";
		modelsEl.id = "ui5-universal-models";
		modelsEl.textContent = JSON.stringify(models);
		document.body.appendChild(modelsEl);
	}

	document.documentElement.setAttribute("data-ssr-mode", report.mode);
	document.documentElement.setAttribute("data-ssr-adopted", `${report.adopted}/${report.total}`);
}

async function hydrateHost(host: HTMLElement): Promise<void> {
	const componentName = host.getAttribute("data-name") as string;
	const componentId = host.getAttribute("data-component-id") ?? "appComponent";
	const containerId = host.getAttribute("data-container-id") ?? `${componentId}-container`;
	if (!host.id) host.id = `${containerId}-host`;

	const tagged = tagSnapshotNodes(host);
	const hydrating = tagged.size > 0;

	console.log(`[ui5.universal] creating component ${componentName} (hydrating=${hydrating})`);
	const component = (await Component.create({
		name: componentName,
		id: componentId,
	})) as Component;
	console.log("[ui5.universal] component created");
	const config = normalizeConfig(component.getManifestEntry("/ui5.universal"));

	const container = new ComponentContainer(containerId, {
		component,
		height: "100%",
	});

	await waitForQuiescence(componentId, config);
	console.log("[ui5.universal] quiescent, mounting");

	let excluded = 0;
	if (hydrating) {
		excluded = applyExclusions(host, tagged, config);
		decloak(host);
		const restoreViews = shadowXmlViewPreserve();
		forge(host, container);
		Core.applyChanges();
		restoreViews();
	} else {
		container.placeAt(host.id);
		Core.applyChanges();
	}

	emitReport(
		host,
		tagged,
		{
			mode: hydrating ? "hydrate" : "csr",
			adopted: 0,
			total: 0,
			lost: [],
			excluded,
			componentId,
			containerId,
		},
		component,
		config,
	);
}

async function run(): Promise<void> {
	const hosts = Array.from(
		document.querySelectorAll("[data-sap-ui-component][data-name]"),
	) as HTMLElement[];
	for (const host of hosts) {
		try {
			await hydrateHost(host);
		} catch (error) {
			// eslint-disable-next-line no-console
			console.error("[ui5.universal] hydration failed for host", host.id, error);
		}
	}
	document.documentElement.setAttribute("data-ssr-settled", "true");
	window.dispatchEvent(new CustomEvent("ui5-universal:settled"));
}

// ComponentSupport-style module side effect: executes once the module is
// loaded via data-sap-ui-on-init.
(Core as any).ready().then(run);

export default { run };
