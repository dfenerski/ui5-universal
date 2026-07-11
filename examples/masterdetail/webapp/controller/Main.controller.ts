import List from "sap/m/List";
import ListItemBase from "sap/m/ListItemBase";
import Page from "sap/m/Page";
import SplitApp from "sap/m/SplitApp";
import Event from "sap/ui/base/Event";
import UIComponent from "sap/ui/core/UIComponent";
import Route from "sap/ui/core/routing/Route";
import BaseController from "./BaseController";

/**
 * @namespace ui5.universal.example.masterdetail.controller
 */
export default class Main extends BaseController {
	public onInit(): void {
		const router = (this.getOwnerComponent() as UIComponent).getRouter();
		(router.getRoute("main") as Route).attachPatternMatched(() => this.showEmployee(0), this);
		(router.getRoute("employee") as Route).attachPatternMatched((event: Event) => {
			const args = event.getParameter("arguments" as never) as { employeeIndex: string };
			this.showEmployee(Number(args.employeeIndex) || 0);
		}, this);
	}

	private showEmployee(index: number): void {
		(this.byId("detailPage") as Page).bindElement({ path: `/employees/${index}`, model: "data" });
		const list = this.byId("masterList") as List;
		const item = list.getItems()[index];
		if (item) {
			list.setSelectedItem(item, true);
		}
	}

	public onSelectEmployee(event: Event): void {
		const item = event.getParameter("listItem" as never) as ListItemBase;
		const list = this.byId("masterList") as List;
		const index = list.getItems().indexOf(item);
		(this.getOwnerComponent() as UIComponent).getRouter().navTo("employee", {
			employeeIndex: Math.max(index, 0),
		});
		(this.byId("splitApp") as SplitApp).toDetail(this.byId("detailPage")!.getId());
	}
}
