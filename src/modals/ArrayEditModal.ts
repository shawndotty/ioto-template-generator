import { App, Modal, ButtonComponent } from "obsidian";
import { t } from "../lang/helpers";

interface ArrayItem {
	id: string;
	value: string;
}

export class ArrayEditModal extends Modal {
	private data: unknown[];
	private items: ArrayItem[];
	private onSave: (result: unknown[]) => void;
	private title: string;

	constructor(
		app: App,
		title: string,
		data: unknown[],
		onSave: (result: unknown[]) => void,
	) {
		super(app);
		this.title = title;
		this.data = Array.isArray(data) ? data : [];
		this.onSave = onSave;
		this.items = this.parseDataToItems(this.data);
	}

	private parseDataToItems(data: unknown[]): ArrayItem[] {
		return data.map((value) => {
			let displayValue: string;
			if (typeof value === "string") {
				displayValue = value;
			} else {
				displayValue = JSON.stringify(value) ?? "";
			}
			return {
				id: Math.random().toString(36).substring(2, 11),
				value: displayValue,
			};
		});
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("array-edit-modal");

		contentEl.createEl("h2", {
			text: t("ARRAY_EDIT_TITLE").replace("${title}", this.title),
		});

		const itemsContainer = contentEl.createDiv({ cls: "array-edit-items" });

		// Render existing items
		this.renderItems(itemsContainer);

		// Footer Actions
		const footer = contentEl.createDiv({ cls: "array-edit-footer" });

		new ButtonComponent(footer)
			.setButtonText(t("ARRAY_EDIT_BTN_ADD_ITEM"))
			.onClick(() => {
				this.items.push({
					id: Math.random().toString(36).substring(2, 11),
					value: "",
				});
				this.renderItems(itemsContainer);
			});

		const actionButtons = footer.createDiv({ cls: "array-edit-actions" });

		new ButtonComponent(actionButtons)
			.setButtonText(t("ARRAY_EDIT_BTN_CANCEL"))
			.onClick(() => this.close());

		new ButtonComponent(actionButtons)
			.setButtonText(t("ARRAY_EDIT_BTN_SAVE"))
			.setCta()
			.onClick(() => this.save());
	}

	private renderItems(container: HTMLElement) {
		container.empty();

		if (this.items.length === 0) {
			container.createDiv({
				cls: "array-edit-empty",
				text: t("GENERATOR_UI_EMPTY_ARRAY"),
			});
			return;
		}

		this.items.forEach((item, index) => {
			const row = container.createDiv({ cls: "array-edit-row" });

			// Value Input
			const valInput = row.createEl("input", {
				type: "text",
				placeholder: t("ARRAY_EDIT_PLACEHOLDER_VALUE"),
				cls: "array-edit-value",
			});
			valInput.value = item.value;
			valInput.onchange = (e) => {
				item.value = (e.target as HTMLInputElement).value;
			};

			// Delete Button
			const delBtn = new ButtonComponent(row)
				.setIcon("trash")
				.setTooltip(t("ARRAY_EDIT_TOOLTIP_DELETE"));
			delBtn.buttonEl.classList.add("clickable-icon", "danger-icon");
			delBtn.onClick(() => {
				this.items.splice(index, 1);
				this.renderItems(container);
			});
		});
	}

	private save() {
		const result: unknown[] = [];

		for (const item of this.items) {
			let finalValue: unknown = item.value;

			// Try to parse JSON for array/object values or numbers/booleans
			const trimmed = item.value.trim();
			if (
				(trimmed.startsWith("[") && trimmed.endsWith("]")) ||
				(trimmed.startsWith("{") && trimmed.endsWith("}")) ||
				trimmed === "true" ||
				trimmed === "false" ||
				(!isNaN(Number(trimmed)) && trimmed !== "")
			) {
				try {
					finalValue = JSON.parse(trimmed) as unknown;
				} catch {
					// Fallback to string
					finalValue = item.value;
				}
			}

			result.push(finalValue);
		}

		this.onSave(result);
		this.close();
	}

	onClose() {
		this.contentEl.empty();
	}
}
