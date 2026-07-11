import ModelSnapshot from "ui5/universal/ModelSnapshot";
import Device from "sap/ui/Device";
import BindingMode from "sap/ui/model/BindingMode";
import JSONModel from "sap/ui/model/json/JSONModel";

export default {
	createDataModel: () => {
		// SSR pages carry the server's model data inline; the client's first
		// render must reproduce the server's exactly, otherwise binding
		// updates would evict adopted DOM. Falls back to local mock data
		// (which is also what the server-side render pass uses).
		return new JSONModel(
			ModelSnapshot.read("data") ?? {
				employees: [
					{ name: "Ada Lovelace", role: "Analyst", bio: "Wrote the first algorithm intended for a machine." },
					{ name: "Emmy Noether", role: "Mathematician", bio: "Symmetries and conservation laws, invariants everywhere." },
					{ name: "Claude Shannon", role: "Engineer", bio: "Information theory; entropy as a measure of surprise." },
					{ name: "Grace Hopper", role: "Rear Admiral", bio: "Compilers, COBOL, and actual bugs taped into logbooks." }
				]
			}
		);
	},

	createDeviceModel: () => {
		const oModel = new JSONModel(Device);
		oModel.setDefaultBindingMode(BindingMode.OneWay);
		return oModel;
	}
};
