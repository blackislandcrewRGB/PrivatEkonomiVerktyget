import type { ManualDataItem } from "../../api";
import { requestIntent, type Intent } from "../../shell/intents";
import { navigate, openSettings, scrollToAnchor } from "../../shell/routes";

/** Goes to where the figure is typed in: the view, its tab, and the card, field or form there. */
export function open(link: ManualDataItem["link"]) {
  if (link.view === "settings" && link.anchor) return openSettings(link.anchor);
  navigate(link.view, { search: link.search ?? "" });
  if (link.editBalance !== undefined) requestIntent({ kind: "overview.editBalance", accountId: link.editBalance });
  if (link.form) requestIntent({ kind: `form.${link.form.name}`, id: link.form.id } as Intent);
  if (link.anchor) scrollToAnchor(link.anchor);
}

/** An item from anywhere in the tool (⌘K): a file is picked on Fyll i, the rest goes to its form. */
export function openFill(i: ManualDataItem) {
  if (i.input !== "upload") return open(i.link);
  navigate("fillin");
  requestIntent({ kind: "imports.pickFile" });
}
