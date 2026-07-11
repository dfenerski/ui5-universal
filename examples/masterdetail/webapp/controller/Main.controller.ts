import ListItemBase from "sap/m/ListItemBase";
import Page from "sap/m/Page";
import SplitApp from "sap/m/SplitApp";
import Event from "sap/ui/base/Event";
import BaseController from "./BaseController";

/**
 * @namespace ui5.universal.example.masterdetail.controller
 */
export default class Main extends BaseController {
	public onInit(): void {
		// show the first employee initially
		(this.byId("detailPage") as Page).bindElement({ path: "/employees/0", model: "data" });
	}

	public onSelectEmployee(event: Event): void {
		const item = event.getParameter("listItem" as never) as ListItemBase;
		const context = item.getBindingContext("data");
		if (context) {
			(this.byId("detailPage") as Page).bindElement({ path: context.getPath(), model: "data" });
		}
		(this.byId("splitApp") as SplitApp).toDetail(this.byId("detailPage")!.getId());
	}
}
