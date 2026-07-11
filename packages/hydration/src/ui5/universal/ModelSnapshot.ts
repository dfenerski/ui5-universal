/**
 * Reads model data inlined by the SSR renderer.
 *
 * The renderer serializes configured models into a single
 * `<script type="application/json" id="ui5-universal-models">` tag so the
 * client's first render reproduces the server's exactly — the markup alone
 * is not a sufficient statistic for hydration, markup + model is.
 *
 * Usage in a component's models module:
 * ```ts
 * createDataModel: () =>
 *     new JSONModel(ModelSnapshot.read("data") ?? fallbackData()),
 * ```
 *
 * @namespace ui5.universal
 */
export default class ModelSnapshot {
	private static cache: Record<string, unknown> | null | undefined;

	public static read<T = unknown>(modelName: string): T | null {
		if (this.cache === undefined) {
			const el = document.getElementById("ui5-universal-models");
			this.cache = el?.textContent ? JSON.parse(el.textContent) : null;
		}
		const value = this.cache?.[modelName];
		return value === undefined ? null : (value as T);
	}
}
