import Lib from "sap/ui/core/Lib";

/**
 * Universal (SSR + hydration) rendering runtime for OpenUI5.
 *
 * @namespace ui5.universal
 */
const thisLib: { [key: string]: unknown } = Lib.init({
	name: "ui5.universal",
	version: "${version}",
	dependencies: ["sap.ui.core"],
	types: [],
	interfaces: [],
	controls: [],
	elements: [],
	noLibraryCSS: true,
}) as { [key: string]: unknown };

export default thisLib;
