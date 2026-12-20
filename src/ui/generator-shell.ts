import {
	App,
	ButtonComponent,
	ItemView,
	Menu,
	Notice,
	Setting,
	TextComponent,
	TFile,
	WorkspaceLeaf,
	setIcon,
} from "obsidian";
import type { ViewStateResult } from "obsidian";
import type {
	ConfigPreset,
	Level,
	TemplateGeneratorSettings,
	TemplateOption,
	TemplateType,
	Usage,
} from "../types/types";
import { TEMPLATE_OPTIONS } from "../models/constants";
import { SWITCHERS_TEMPLATE_OPTIONS } from "../models/constantsSwitcher";
import {
	USAGES,
	TEMPLATE_TYPES,
	cloneJson,
	helpTitle,
	isPlainRecord,
	isRequiredOption,
	isUsageActive,
	stripUiConfigFields,
	typeAbbreviation,
	usageAbbreviation,
	validateJsonInput,
} from "../models/generator-ui";
import type { ActiveTab, GeneratorDraft } from "../models/generator-ui";
import {
	DraftController,
	type DraftSaveState,
	type DraftSource,
	type DraftState,
} from "../services/draft-service";
import { ConfirmModal } from "../modals/ConfirmModal";
import { ImagePreviewModal } from "../modals/ImagePreviewModal";
import { ObjectEditModal } from "../modals/ObjectEditModal";
import { ArrayEditModal } from "../modals/ArrayEditModal";
import { FolderPickerModal } from "../ui/pickers/folder-picker";
import { FilePickerModal } from "../ui/pickers/file-picker";
import { PresetLoadModal } from "../modals/PresetLoadModal";
import { PresetSaveModal } from "../modals/PresetSaveModal";
import type IOTOTemplateGeneratorPlugin from "../main";
import { t } from "../lang/helpers";
import { IotoSettingsService } from "../services/ioto-settings-services";
import { normalizePrefix } from "../services/template-path-services";

type SettingsTarget = Record<string, unknown>;

interface ActionButtonOptions {
	label?: string;
	icon?: string;
	tooltip?: string;
	iconOnly?: boolean;
	cta?: boolean;
	onClick: (evt: MouseEvent) => void;
}

/**
 * 生成器视图外壳：负责布局、表单渲染、草稿自动保存、响应式与无障碍交互。
 * 与模板类型强相关的逻辑（导入解析、生成、默认模板路径）由子类提供。
 */
export abstract class GeneratorViewShell extends ItemView {
	app: App;
	plugin: IOTOTemplateGeneratorPlugin;
	type: TemplateType = "Selector";
	usage: Usage = "Input";
	folderSettings: SettingsTarget = {};
	noteSettings: SettingsTarget = {};
	activeOption: TemplateOption | null = null;
	importedFile: TFile | null = null;
	activeTab: ActiveTab = "Folder";
	platformListCollapsed = false;
	rightPanelCollapsed = false;

	/** 表单最近一次「与文件同步」时的快照；null = 无基线（空表单/手点页签）。 */
	protected loadedBaseline: string | null = null;
	protected leftContainer!: HTMLElement;
	protected middleContainer!: HTMLElement;
	protected rightContainer!: HTMLElement;
	protected gridEl!: HTMLElement;
	protected headerEl!: HTMLElement;
	protected chipsEl!: HTMLElement;
	protected formHostEl!: HTMLElement;
	protected draft: DraftController<DraftState>;
	protected draftStatus: DraftSaveState = "saved";

	private currentTemplateSlot: HTMLElement | null = null;
	private tabButtons = new Map<ActiveTab, HTMLButtonElement>();
	private controlUpdaters = new Map<TemplateOption, () => void>();
	private guideCardDismissed = false;
	private inlineHelpOpenOpt: TemplateOption | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: IOTOTemplateGeneratorPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.app = plugin.app;
		this.draft = new DraftController<DraftState>({
			app: this.app,
			settings: this.plugin.settings,
			save: () => this.plugin.saveSettings(),
			getState: () => this.draftState(),
			applyDraft: (draft, source) => this.applyDraft(draft, source),
			onSaveStateChange: (state) => this.handleDraftStateChange(state),
		});
	}

	// ---- 子类必须提供的模板类型相关逻辑 ----

	protected abstract resolveSearchRoots(): string[];
	protected abstract getDefaultTemplatePath(type: TemplateType): string;
	protected abstract openImportModal(): void;
	protected abstract generateScript(): void;
	abstract importTemplate(
		file: TFile,
		expectedType?: TemplateType,
	): Promise<boolean>;

	/** 用户前缀在点击时现读：插件设置改了不必重开视图。 */
	protected userPrefix(): string {
		return (
			normalizePrefix(
				new IotoSettingsService(this.app).getUserTemplatePrefix(),
			) ?? ""
		);
	}

	// ---- 生命周期 ----

	async onOpen(): Promise<void> {
		const container = this.contentEl;
		container.empty();
		container.addClass("ioto-template-generator-container");

		await this.draft.start();

		this.gridEl = container.createDiv({ cls: "sync-generator-grid" });
		if (this.platformListCollapsed) this.gridEl.addClass("usages-collapsed");
		if (this.rightPanelCollapsed) this.gridEl.addClass("right-collapsed");

		this.leftContainer = this.gridEl.createDiv({
			cls: "sync-generator-left",
		});
		this.renderUsageList(this.leftContainer);
		this.leftContainer.addEventListener("click", (evt) => {
			const item = (evt.target as HTMLElement).closest<HTMLElement>(
				".usage-item",
			);
			if (!item) return;
			const itemType = item.dataset.type as TemplateType | undefined;
			const itemUsage = item.dataset.usage as Usage | undefined;
			if (!itemType || !itemUsage) return;
			void this.handleUsageClick(itemType, itemUsage);
		});

		this.middleContainer = this.gridEl.createDiv({
			cls: "sync-generator-middle",
		});
		this.rightContainer = this.gridEl.createDiv({
			cls: "sync-generator-right",
		});

		this.renderMiddleColumn();
		this.renderRightColumn();
	}

	async onClose(): Promise<void> {
		await this.draft.flush();
	}

	// ---- 视图状态 / UI 状态持久化 ----

	getState(): Record<string, unknown> {
		const base = super.getState();
		return {
			...base,
			tgUi: {
				usageCollapsed: this.platformListCollapsed,
				rightCollapsed: this.rightPanelCollapsed,
				activeTab: this.activeTab,
			},
		};
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		await super.setState(state, result);
		if (!isPlainRecord(state)) return;
		const ui = state.tgUi;
		if (!isPlainRecord(ui)) return;
		if (typeof ui.usageCollapsed === "boolean") {
			this.platformListCollapsed = ui.usageCollapsed;
		}
		if (typeof ui.rightCollapsed === "boolean") {
			this.rightPanelCollapsed = ui.rightCollapsed;
		}
		if (ui.activeTab === "Folder" || ui.activeTab === "Note") {
			this.activeTab = ui.activeTab;
		}
	}

	private persistUiState(): void {
		try {
			this.app.workspace.requestSaveLayout();
		} catch {
			// 非关键 UI 状态，失败不打断操作
		}
	}

	// ---- 草稿集成 ----

	private draftState(): DraftState {
		return {
			type: this.type,
			usage: this.usage,
			activeTab: this.activeTab,
			folderSettings: this.folderSettings,
			noteSettings: this.noteSettings,
		};
	}

	private applyDraft(draft: GeneratorDraft, source: DraftSource | null): void {
		this.type = draft.type;
		this.usage = draft.usage;
		this.activeTab = draft.activeTab;
		this.folderSettings = isPlainRecord(draft.folderSettings)
			? draft.folderSettings
			: {};
		this.noteSettings = isPlainRecord(draft.noteSettings)
			? draft.noteSettings
			: {};
		this.importedFile = null;
		if (source) {
			const file = this.app.vault.getAbstractFileByPath(source.path);
			if (file instanceof TFile) this.importedFile = file;
		}
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
	}

	private handleDraftStateChange(state: DraftSaveState): void {
		this.draftStatus = state;
		this.updateStatusChips();
	}

	protected markDirty(force = false): void {
		this.draft.markDirty(force);
	}

	/** 表单的可比较快照；只覆盖「会被写回文件」的四块。 */
	protected snapshotConfig(): string {
		return JSON.stringify({
			usage: this.usage,
			type: this.type,
			folderSettings: this.folderSettings,
			noteSettings: this.noteSettings,
		});
	}

	hasUnsavedChanges(): boolean {
		return (
			(this.loadedBaseline !== null &&
				this.loadedBaseline !== this.snapshotConfig()) ||
			this.draft.hasDirty()
		);
	}

	clearBaseline(): void {
		this.loadedBaseline = null;
	}

	protected confirm(
		title: string,
		message: string,
		confirmLabel?: string,
	): Promise<boolean> {
		return new Promise((resolve) => {
			new ConfirmModal(this.app, title, message, resolve, {
				confirmLabel,
			}).open();
		});
	}

	// ---- 左栏：用法列表 ----

	protected renderUsageList(container: HTMLElement): void {
		container.empty();

		const header = container.createDiv({ cls: "usage-header" });
		header.createEl("h3", { text: t("GENERATOR_VIEW_USAGE_TITLE") });
		const toggle = header.createEl("button", {
			cls: "usage-toggle",
			attr: {
				type: "button",
				"aria-label": t("GENERATOR_UI_TOGGLE_USAGES"),
				title: t("GENERATOR_UI_TOGGLE_USAGES"),
				"aria-expanded": String(!this.platformListCollapsed),
			},
		});
		setIcon(
			toggle,
			this.platformListCollapsed ? "chevrons-right" : "chevrons-left",
		);
		toggle.onclick = () => this.toggleUsageCollapse(toggle);

		this.currentTemplateSlot = container.createDiv({
			cls: "ioto-tg-current-template-slot",
		});
		this.renderCurrentTemplateCard();

		for (const type of TEMPLATE_TYPES) {
			const group = container.createDiv({ cls: "usage-group" });
			const typeTitle = group.createEl("h4", { cls: "usage-type" });
			typeTitle.createSpan({ cls: "usage-type-full", text: t(type) });
			typeTitle.createSpan({
				cls: "usage-type-abbr",
				text: typeAbbreviation(type),
				attr: { title: t(type), "aria-label": t(type) },
			});
			const list = group.createEl("ul", { cls: "usage-list" });
			for (const usage of USAGES) {
				const isActive = isUsageActive(
					type,
					usage,
					this.type,
					this.usage,
				);
				const li = list.createEl("li", {
					cls: `usage-item${isActive ? " is-active" : ""}`,
					attr: { "data-type": type, "data-usage": usage },
				});
				const label = `${t(type)} · ${t(usage)}`;
				const btn = li.createEl("button", {
					cls: "usage-item-btn",
					attr: {
						type: "button",
						title: label,
						"aria-label": label,
						"aria-pressed": String(isActive),
					},
				});
				btn.createSpan({ cls: "usage-full", text: t(usage) });
				btn.createSpan({
					cls: "usage-abbr",
					text: usageAbbreviation(usage),
					attr: { "aria-hidden": "true" },
				});
			}
		}
	}

	private toggleUsageCollapse(toggle: HTMLButtonElement): void {
		this.platformListCollapsed = !this.platformListCollapsed;
		this.gridEl.toggleClass("usages-collapsed", this.platformListCollapsed);
		toggle.setAttribute(
			"aria-expanded",
			String(!this.platformListCollapsed),
		);
		setIcon(
			toggle,
			this.platformListCollapsed ? "chevrons-right" : "chevrons-left",
		);
		this.persistUiState();
	}

	private renderCurrentTemplateCard(): void {
		const slot = this.currentTemplateSlot;
		if (!slot) return;
		slot.empty();

		const name = this.importedFile
			? this.importedFile.basename
			: t("GENERATOR_UI_NO_TEMPLATE");
		const defaultPath = this.getDefaultTemplatePath(this.type);

		const full = slot.createDiv({ cls: "ioto-tg-current-template" });
		full.createDiv({
			cls: "ioto-tg-side-title",
			text: t("GENERATOR_UI_CURRENT_TEMPLATE_TITLE"),
		});
		const nameRow = full.createDiv({
			cls: "ioto-tg-current-template-row",
		});
		const nameEl = nameRow.createSpan({
			cls: "ioto-tg-current-template-name",
			text: name,
		});
		if (this.importedFile) nameEl.setAttribute("title", this.importedFile.path);
		this.createIconButton(
			nameRow,
			"download",
			t("GENERATOR_VIEW_BTN_IMPORT_TEMPLATE"),
			() => this.openImportModal(),
		);

		const defaultStatus = full.createDiv({
			cls: `ioto-tg-default-status${defaultPath ? " is-set" : ""}`,
			text: defaultPath
				? t("GENERATOR_UI_DEFAULT_TEMPLATE_CONFIGURED")
				: t("GENERATOR_UI_DEFAULT_TEMPLATE_UNCONFIGURED"),
		});
		if (defaultPath) defaultStatus.setAttribute("title", defaultPath);

		const compact = slot.createDiv({
			cls: "ioto-tg-current-template-compact",
		});
		this.createIconButton(
			compact,
			"download",
			this.importedFile
				? this.importedFile.basename
				: t("GENERATOR_VIEW_BTN_IMPORT_TEMPLATE"),
			() => this.openImportModal(),
		);
	}

	private createIconButton(
		container: HTMLElement,
		icon: string,
		label: string,
		onClick: (evt: MouseEvent) => void,
	): HTMLButtonElement {
		const btn = container.createEl("button", {
			cls: "ioto-tg-icon-btn",
			attr: { type: "button", "aria-label": label, title: label },
		});
		setIcon(btn, icon);
		btn.onclick = (evt) => {
			evt.stopPropagation();
			onClick(evt);
		};
		return btn;
	}

	protected refreshLeftState(): void {
		if (!this.leftContainer) return;
		this.leftContainer
			.querySelectorAll<HTMLElement>(".usage-item")
			.forEach((el) => {
				const active = isUsageActive(
					el.dataset.type,
					el.dataset.usage,
					this.type,
					this.usage,
				);
				el.toggleClass("is-active", active);
				const btn = el.querySelector<HTMLButtonElement>(
					".usage-item-btn",
				);
				if (btn) btn.setAttribute("aria-pressed", String(active));
			});
		this.renderCurrentTemplateCard();
	}

	protected async handleUsageClick(
		nextType: TemplateType,
		nextUsage: Usage,
	): Promise<void> {
		if (nextType === this.type && nextUsage === this.usage) return;
		if (this.hasUnsavedChanges()) {
			const ok = await this.confirm(
				t("GENERATOR_UI_CONFIRM_SWITCH_TITLE"),
				t("GENERATOR_UI_CONFIRM_SWITCH_MESSAGE"),
				t("GENERATOR_UI_CONFIRM_SWITCH_ACCEPT"),
			);
			if (!ok) return;
		}
		await this.draft.flush();
		this.type = nextType;
		this.usage = nextUsage;
		this.importedFile = null;
		this.folderSettings = {};
		this.noteSettings = {};
		this.activeTab = "Folder";
		this.activeOption = null;
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
		this.inlineHelpOpenOpt = null;
		this.draft.setSource(null);
		this.refreshLeftState();
		this.renderMiddleColumn();
		this.renderRightColumn();
		this.markDirty(true);
	}

	// ---- 中栏：头部 / 动作栏 / 页签 / 表单 ----

	protected renderMiddleColumn(): void {
		if (!this.middleContainer) return;
		const scrollTop = this.middleContainer.scrollTop;
		this.middleContainer.empty();
		this.middleContainer.scrollTop = scrollTop;
		this.controlUpdaters.clear();
		this.inlineHelpOpenOpt = null;

		this.headerEl = this.middleContainer.createDiv({
			cls: "ioto-tg-header",
		});
		const headerMain = this.headerEl.createDiv({
			cls: "ioto-tg-header-main",
		});
		headerMain.createEl("h2", {
			cls: "ioto-tg-header-title",
			text: `${t(this.type)} · ${t(this.usage)}`,
		});
		this.chipsEl = this.headerEl.createDiv({
			cls: "ioto-tg-status-chips",
		});
		const headerActions = this.headerEl.createDiv({
			cls: "ioto-tg-header-actions",
		});
		this.createActionButton(headerActions, {
			label: t("GENERATOR_VIEW_BTN_GENERATE"),
			icon: "file-output",
			cta: true,
			onClick: () => this.generateScript(),
		});

		const body = this.middleContainer.createDiv({ cls: "ioto-tg-body" });
		this.renderActionBar(body);
		this.renderTabs(body);
		this.formHostEl = body.createDiv({ cls: "ioto-tg-form-host" });
		this.formHostEl.id = "ioto-tg-form-panel";
		this.formHostEl.setAttribute("role", "tabpanel");
		this.renderFormContent();
		this.updateStatusChips();
	}

	private updateStatusChips(): void {
		if (!this.chipsEl) return;
		this.chipsEl.empty();

		const templateChip = this.chipsEl.createDiv({
			cls: "ioto-tg-chip is-accent",
		});
		const templateIcon = templateChip.createSpan({
			cls: "ioto-tg-chip-icon",
		});
		setIcon(templateIcon, "file-text");
		templateChip.createSpan({
			text: `${t("GENERATOR_UI_STATUS_CURRENT_TEMPLATE")}: ${
				this.importedFile
					? this.importedFile.basename
					: t("GENERATOR_UI_NO_TEMPLATE")
			}`,
		});
		if (this.importedFile) {
			templateChip.setAttribute("title", this.importedFile.path);
		}

		const draftChip = this.chipsEl.createDiv({ cls: "ioto-tg-chip" });
		let iconName = "check";
		let text = t("GENERATOR_UI_STATUS_SAVED");
		switch (this.draftStatus) {
			case "unsaved":
				iconName = "pencil";
				text = t("GENERATOR_UI_STATUS_UNSAVED");
				draftChip.addClass("is-warning");
				break;
			case "saving":
				iconName = "loader";
				text = t("GENERATOR_UI_STATUS_SAVING");
				break;
			case "restored":
				iconName = "history";
				text = t("GENERATOR_UI_STATUS_RESTORED");
				draftChip.addClass("is-accent");
				break;
			case "saved":
			default:
				break;
		}
		const draftIcon = draftChip.createSpan({
			cls: "ioto-tg-chip-icon",
		});
		setIcon(draftIcon, iconName);
		draftChip.createSpan({ text });
	}

	private renderActionBar(parent: HTMLElement): void {
		const bar = parent.createDiv({ cls: "action-bar" });

		const templateGroup = bar.createDiv({ cls: "ioto-tg-action-group" });
		this.createActionButton(templateGroup, {
			label: t("GENERATOR_VIEW_BTN_IMPORT_TEMPLATE"),
			icon: "download",
			tooltip: t("GENERATOR_VIEW_BTN_IMPORT_TEMPLATE"),
			onClick: () => this.openImportModal(),
		});
		if (this.getDefaultTemplatePath(this.type)) {
			this.createActionButton(templateGroup, {
				label: t("GENERATOR_VIEW_BTN_LOAD_DEFAULT"),
				icon: "file-down",
				tooltip: t("GENERATOR_VIEW_BTN_LOAD_DEFAULT"),
				onClick: () => {
					void this.loadDefaultTemplate();
				},
			});
		}

		const presetGroup = bar.createDiv({ cls: "ioto-tg-action-group" });
		this.createActionButton(presetGroup, {
			label: t("GENERATOR_VIEW_BTN_PRESETS"),
			icon: "bookmark",
			tooltip: t("GENERATOR_VIEW_BTN_PRESETS"),
			onClick: () => this.openPresetLoadModal(),
		});
		this.createActionButton(presetGroup, {
			label: t("GENERATOR_VIEW_BTN_SAVE_PRESET"),
			icon: "save",
			tooltip: t("GENERATOR_VIEW_BTN_SAVE_PRESET"),
			onClick: () => this.openPresetSaveModal(),
		});

		const auxGroup = bar.createDiv({
			cls: "ioto-tg-action-group ioto-tg-action-group-end",
		});
		this.createActionButton(auxGroup, {
			icon: "map",
			iconOnly: true,
			tooltip: t("MAP_BTN_MAP"),
			onClick: () => {
				void this.plugin.activateMapView();
			},
		});
		this.createActionButton(auxGroup, {
			icon: "more-horizontal",
			iconOnly: true,
			tooltip: t("GENERATOR_UI_BTN_MORE"),
			onClick: (evt) => this.openMoreMenu(evt),
		});
	}

	private openMoreMenu(evt: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((item) => {
			item.setTitle(t("GENERATOR_UI_BTN_RESET_FORM"))
				.setIcon("rotate-ccw")
				.onClick(() => {
					void this.confirmResetForm();
				});
		});
		menu.addSeparator();
		menu.addItem((item) => {
			item.setTitle(t("GENERATOR_UI_BTN_DISCARD_DRAFT"))
				.setIcon("trash")
				.onClick(() => {
					void this.confirmDiscardDraft();
				});
		});
		menu.showAtMouseEvent(evt);
	}

	private async confirmResetForm(): Promise<void> {
		const ok = await this.confirm(
			t("GENERATOR_UI_CONFIRM_RESET_TITLE"),
			t("GENERATOR_UI_CONFIRM_RESET_MESSAGE"),
			t("GENERATOR_UI_CONFIRM_RESET_ACCEPT"),
		);
		if (!ok) return;
		await this.draft.flush();
		this.folderSettings = {};
		this.noteSettings = {};
		this.importedFile = null;
		this.activeOption = null;
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
		this.draft.setSource(null);
		this.refreshLeftState();
		this.renderMiddleColumn();
		this.renderRightColumn();
		this.markDirty(true);
	}

	private async confirmDiscardDraft(): Promise<void> {
		const ok = await this.confirm(
			t("GENERATOR_UI_CONFIRM_DISCARD_TITLE"),
			t("GENERATOR_UI_CONFIRM_DISCARD_MESSAGE"),
			t("GENERATOR_UI_CONFIRM_DISCARD_ACCEPT"),
		);
		if (!ok) return;
		this.folderSettings = {};
		this.noteSettings = {};
		this.importedFile = null;
		this.activeOption = null;
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
		this.activeTab = "Folder";
		this.draft.setSource(null);
		await this.draft.clear();
		this.refreshLeftState();
		this.renderMiddleColumn();
		this.renderRightColumn();
	}

	private createActionButton(
		container: HTMLElement,
		opts: ActionButtonOptions,
	): HTMLButtonElement {
		const cls = [
			"ioto-tg-btn",
			opts.iconOnly ? "is-icon-only" : "",
			opts.cta ? "mod-cta" : "",
		]
			.filter(Boolean)
			.join(" ");
		const btn = container.createEl("button", {
			cls,
			attr: { type: "button" },
		});
		if (opts.tooltip) {
			btn.setAttribute("title", opts.tooltip);
			btn.setAttribute("aria-label", opts.tooltip);
		} else if (opts.label) {
			btn.setAttribute("aria-label", opts.label);
		}
		if (opts.icon) {
			const iconEl = btn.createSpan({ cls: "ioto-tg-btn-icon" });
			setIcon(iconEl, opts.icon);
		}
		if (opts.label && !opts.iconOnly) {
			btn.createSpan({ text: opts.label });
		}
		btn.onclick = (evt) => {
			evt.preventDefault();
			opts.onClick(evt);
		};
		return btn;
	}

	// ---- 页签 ----

	private renderTabs(parent: HTMLElement): void {
		this.tabButtons.clear();
		if (this.type !== "Selector") return;

		const tabs: ActiveTab[] = ["Folder", "Note"];
		const tablist = parent.createDiv({
			cls: "settings-tabs",
			attr: {
				role: "tablist",
				"aria-label": t("GENERATOR_VIEW_SETTINGS_SUFFIX"),
			},
		});
		const tabLabels: Record<ActiveTab, string> = {
			Folder: `${t("GENERATOR_VIEW_TAB_FOLDER")} ${t("GENERATOR_VIEW_SETTINGS_SUFFIX")}`,
			Note: `${t("GENERATOR_VIEW_TAB_NOTE")} ${t("GENERATOR_VIEW_SETTINGS_SUFFIX")}`,
		};

		for (const tab of tabs) {
			const active = this.activeTab === tab;
			const btn = tablist.createEl("button", {
				cls: `settings-tab-btn${active ? " is-active" : ""}`,
				attr: {
					type: "button",
					role: "tab",
					id: `ioto-tg-tab-${tab}`,
					"aria-controls": "ioto-tg-form-panel",
					"aria-selected": String(active),
					tabindex: active ? "0" : "-1",
					"data-tab": tab,
				},
				text: tabLabels[tab],
			});
			btn.onclick = () => this.selectTab(tab);
			btn.onkeydown = (evt) =>
				this.handleTabKeydown(evt, tab, tabs, tablist);
			this.tabButtons.set(tab, btn);
		}
	}

	private selectTab(tab: ActiveTab): void {
		if (this.activeTab === tab) return;
		this.activeTab = tab;
		this.activeOption = null;
		this.renderFormContent();
		this.persistUiState();
	}

	private handleTabKeydown(
		evt: KeyboardEvent,
		current: ActiveTab,
		tabs: ActiveTab[],
		tablist: HTMLElement,
	): void {
		const idx = tabs.indexOf(current);
		let next: ActiveTab | null = null;
		switch (evt.key) {
			case "ArrowRight":
				next = tabs[(idx + 1) % tabs.length] ?? null;
				break;
			case "ArrowLeft":
				next = tabs[(idx - 1 + tabs.length) % tabs.length] ?? null;
				break;
			case "Home":
				next = tabs[0] ?? null;
				break;
			case "End":
				next = tabs[tabs.length - 1] ?? null;
				break;
			default:
				return;
		}
		if (!next) return;
		evt.preventDefault();
		this.selectTab(next);
		tablist
			.querySelector<HTMLButtonElement>(`#ioto-tg-tab-${next}`)
			?.focus();
	}

	private updateTabButtons(): void {
		for (const [tab, btn] of this.tabButtons) {
			const active = tab === this.activeTab;
			btn.toggleClass("is-active", active);
			btn.setAttribute("aria-selected", String(active));
			btn.setAttribute("tabindex", active ? "0" : "-1");
		}
	}

	// ---- 表单 ----

	private getOptionsForCurrentView(): TemplateOption[] {
		if (this.type === "Switcher") {
			return SWITCHERS_TEMPLATE_OPTIONS.filter(
				(o) =>
					o.level === "Folder" &&
					o.for === this.usage &&
					o.type === "Switcher",
			).sort((a, b) => a.order - b.order);
		}
		const level: Level = this.activeTab;
		return TEMPLATE_OPTIONS.filter(
			(o) =>
				o.level === level &&
				o.for === this.usage &&
				o.type === "Selector",
		).sort((a, b) => a.order - b.order);
	}

	private getTargetForLevel(level: Level): SettingsTarget {
		return level === "Note" ? this.noteSettings : this.folderSettings;
	}

	private shouldShowGuide(): boolean {
		if (this.importedFile || this.guideCardDismissed) return false;
		return (
			Object.keys(this.folderSettings).length === 0 &&
			Object.keys(this.noteSettings).length === 0
		);
	}

	private renderFormContent(): void {
		const host = this.formHostEl;
		if (!host) return;
		const options = this.getOptionsForCurrentView();
		this.controlUpdaters.clear();
		this.inlineHelpOpenOpt = null;
		host.empty();

		if (this.type === "Selector") {
			host.setAttribute("aria-labelledby", `ioto-tg-tab-${this.activeTab}`);
		} else {
			host.removeAttribute("aria-labelledby");
		}
		this.updateTabButtons();

		if (!this.activeOption || !options.includes(this.activeOption)) {
			this.activeOption = options[0] ?? null;
		}

		if (options.length === 0) {
			this.renderEmptyState(host);
			this.renderRightColumn();
			return;
		}

		if (this.shouldShowGuide()) this.renderGuideCard(host);

		for (const opt of options) {
			const target = this.getTargetForLevel(opt.level);
			this.renderOptionRow(host, opt, target);
		}

		this.renderRightColumn();
	}

	private renderEmptyState(parent: HTMLElement): void {
		const empty = parent.createDiv({ cls: "ioto-tg-empty-state" });
		const icon = empty.createDiv({ cls: "ioto-tg-empty-icon" });
		setIcon(icon, "inbox");
		empty.createDiv({
			cls: "ioto-tg-empty-title",
			text: t("GENERATOR_UI_EMPTY_TITLE"),
		});
		empty.createDiv({
			cls: "ioto-tg-empty-desc",
			text: t("GENERATOR_UI_EMPTY_DESC"),
		});
	}

	private renderGuideCard(parent: HTMLElement): void {
		const card = parent.createDiv({ cls: "ioto-tg-guide-card" });
		const head = card.createDiv({ cls: "ioto-tg-guide-head" });
		head.createDiv({
			cls: "ioto-tg-guide-title",
			text: t("GENERATOR_UI_GUIDE_TITLE"),
		});
		this.createIconButton(
			head,
			"x",
			t("GENERATOR_UI_GUIDE_CLOSE"),
			() => {
				this.guideCardDismissed = true;
				this.renderFormContent();
			},
		);
		card.createDiv({
			cls: "ioto-tg-guide-desc",
			text: t("GENERATOR_UI_GUIDE_DESC"),
		});
		const actions = card.createDiv({ cls: "ioto-tg-guide-actions" });
		this.createActionButton(actions, {
			label: t("GENERATOR_UI_BTN_IMPORT"),
			icon: "download",
			onClick: () => this.openImportModal(),
		});
		if (this.getDefaultTemplatePath(this.type)) {
			this.createActionButton(actions, {
				label: t("GENERATOR_VIEW_BTN_LOAD_DEFAULT"),
				icon: "file-down",
				onClick: () => {
					void this.loadDefaultTemplate();
				},
			});
		} else {
			card.createDiv({
				cls: "ioto-tg-guide-note",
				text: t("GENERATOR_UI_GUIDE_NO_DEFAULT"),
			});
		}
		this.createActionButton(actions, {
			label: t("GENERATOR_VIEW_BTN_PRESETS"),
			icon: "bookmark",
			onClick: () => this.openPresetLoadModal(),
		});
	}

	private renderOptionRow(
		parent: HTMLElement,
		opt: TemplateOption,
		target: SettingsTarget,
	): void {
		const wrapper = parent.createDiv({ cls: "ioto-tg-option-row" });
		const s = new Setting(wrapper)
			.setClass("ioto-tg-setting-row")
			.setName(helpTitle(opt));
		s.settingEl.dataset.iotoTgSetting = opt.name;
		s.nameEl.addClass("ioto-tg-setting-name");
		s.nameEl.onclick = () => this.setActiveOption(opt);
		if (isRequiredOption(opt)) {
			s.nameEl.createSpan({
				cls: "ioto-tg-required-mark",
				text: "*",
				attr: {
					"aria-label": t("GENERATOR_UI_REQUIRED_MARK_TOOLTIP"),
					title: t("GENERATOR_UI_REQUIRED_MARK_TOOLTIP"),
				},
			});
		}
		const helpBtn = s.nameEl.createEl("button", {
			cls: "ioto-tg-help-icon",
			attr: {
				type: "button",
				"aria-label": t("GENERATOR_UI_HELP_BTN"),
				title: t("GENERATOR_UI_HELP_BTN"),
				"aria-expanded": "false",
			},
		});
		setIcon(helpBtn, "help-circle");
		const inlineHelp = wrapper.createDiv({
			cls: "ioto-tg-inline-help",
		});
		helpBtn.onclick = (evt) => {
			evt.stopPropagation();
			const visible = this.inlineHelpOpenOpt === opt;
			if (visible) {
				inlineHelp.removeClass("is-visible");
				inlineHelp.empty();
				helpBtn.setAttribute("aria-expanded", "false");
				this.inlineHelpOpenOpt = null;
			} else {
				this.inlineHelpOpenOpt = opt;
				this.renderHelpContent(inlineHelp, opt);
				inlineHelp.addClass("is-visible");
				helpBtn.setAttribute("aria-expanded", "true");
			}
			this.setActiveOption(opt);
		};

		const handleFocus = (el: HTMLElement) => {
			this.addFocusListener(el, opt);
		};

		if (opt.valueType === "boolean") {
			s.addToggle((toggle) => {
				toggle.setValue(this.readBoolean(target, opt)).onChange((val) => {
					target[opt.name] = val;
					this.markDirty();
				});
				this.registerUpdater(opt, () => {
					toggle.setValue(this.readBoolean(target, opt));
				});
				handleFocus(toggle.toggleEl);
			});
		} else if (opt.valueType === "array") {
			if (opt.name === "switchers" && this.type === "Switcher") {
				this.renderSwitchersField(wrapper, s, opt, target, handleFocus);
			} else {
				this.renderJsonField(
					wrapper,
					s,
					opt,
					target,
					"array",
					handleFocus,
				);
			}
		} else if (opt.valueType === "object") {
			this.renderJsonField(
				wrapper,
				s,
				opt,
				target,
				"object",
				handleFocus,
			);
		} else if (opt.valueType === "integer") {
			if (opt.asSelector) {
				s.addDropdown((dropdown) => {
					for (const choice of opt.choices ?? []) {
						dropdown.addOption(
							String(choice.value),
							choice.label,
						);
					}
					const read = () =>
						this.readPathValue(target, opt) ||
						this.defaultString(opt);
					dropdown.setValue(read());
					dropdown.onChange((val) => {
						target[opt.name] = val;
						this.markDirty();
					});
					this.registerUpdater(opt, () => {
						dropdown.setValue(read());
					});
					handleFocus(dropdown.selectEl);
				});
			} else {
				s.addText((text) => {
					text.setPlaceholder(
						opt.example || this.defaultString(opt),
					);
					text.setValue(this.readPathValue(target, opt));
					text.onChange((val) => {
						if (/^\d*$/.test(val)) {
							target[opt.name] = val;
							this.markDirty();
						}
					});
					text.inputEl.type = "number";
					this.registerUpdater(opt, () => {
						text.setValue(this.readPathValue(target, opt));
					});
					handleFocus(text.inputEl);
				});
			}
		} else if (opt.valueType === "path") {
			s.addText((text) => {
				text.setPlaceholder(opt.example || "");
				text.setValue(this.readPathValue(target, opt));
				text.onChange((val) => {
					target[opt.name] = val;
					this.markDirty();
				});
				this.registerUpdater(opt, () => {
					text.setValue(this.readPathValue(target, opt));
				});
				handleFocus(text.inputEl);
			}).addButton((btn) => {
				btn.setIcon("folder")
					.setTooltip(t("GENERATOR_UI_CHOOSE_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(this.app, (selectedFolder) => {
							target[opt.name] = selectedFolder.path;
							this.controlUpdaters.get(opt)?.();
							this.markDirty();
						}).open();
					});
			});
		} else if (opt.valueType === "file") {
			if (opt.name === "template") {
				s.addButton((btn) => {
					btn.setButtonText(t("GENERATOR_UI_PREFIX")).onClick(
						() => {
							const prefix = this.userPrefix();
							target[opt.name] = prefix
								? `${prefix}-TP-${t(this.usage)}-${t("Switcher")}-`
								: `TP-${t(this.usage)}-${t("Switcher")}-`;
							this.controlUpdaters.get(opt)?.();
							this.markDirty();
						},
					);
				});
			}
			s.addText((text) => {
				text.setPlaceholder(opt.example || "");
				text.setValue(this.readPathValue(target, opt));
				text.onChange((val) => {
					target[opt.name] = val;
					this.markDirty();
				});
				this.registerUpdater(opt, () => {
					text.setValue(this.readPathValue(target, opt));
				});
				this.applyRequired(text.inputEl, opt);
				handleFocus(text.inputEl);
			}).addButton((btn) => {
				btn.setIcon("file")
					.setTooltip(t("GENERATOR_UI_CHOOSE_FILE"))
					.onClick(() => {
						new FilePickerModal(
							this.app,
							(selectedFile) => {
								target[opt.name] = selectedFile.basename;
								this.controlUpdaters.get(opt)?.();
								this.markDirty();
							},
							{
								roots: this.resolveSearchRoots(),
								includes: [t(this.usage)],
							},
						).open();
					});
			});
		} else {
			s.addText((text) => {
				text.setPlaceholder(opt.example || this.defaultString(opt));
				text.setValue(this.readPathValue(target, opt));
				text.onChange((val) => {
					target[opt.name] = val;
					this.markDirty();
				});
				this.registerUpdater(opt, () => {
					text.setValue(this.readPathValue(target, opt));
				});
				this.applyRequired(text.inputEl, opt);
				handleFocus(text.inputEl);
			});
		}
	}

	private registerUpdater(opt: TemplateOption, updater: () => void): void {
		this.controlUpdaters.set(opt, updater);
	}

	private applyRequired(inputEl: HTMLElement, opt: TemplateOption): void {
		if (isRequiredOption(opt)) {
			inputEl.setAttribute("aria-required", "true");
		}
	}

	private readBoolean(target: SettingsTarget, opt: TemplateOption): boolean {
		const value = target[opt.name];
		if (typeof value === "boolean") return value;
		const def: unknown = opt.defaultValue;
		return def === true;
	}

	private readString(target: SettingsTarget, opt: TemplateOption): string {
		const value = target[opt.name];
		if (typeof value === "string") return value;
		if (typeof value === "number" || typeof value === "boolean") {
			return String(value);
		}
		return "";
	}

	private defaultString(opt: TemplateOption): string {
		const def: unknown = opt.defaultValue;
		if (def === undefined || def === null) return "";
		if (typeof def === "string") return def;
		if (typeof def === "number" || typeof def === "boolean") {
			return String(def);
		}
		return JSON.stringify(def) ?? "";
	}

	private readPathValue(
		target: SettingsTarget,
		opt: TemplateOption,
	): string {
		const value = this.readString(target, opt);
		if (value !== "") return value;
		return this.defaultString(opt);
	}

	private renderJsonField(
		wrapper: HTMLElement,
		s: Setting,
		opt: TemplateOption,
		target: SettingsTarget,
		kind: "array" | "object",
		handleFocus: (el: HTMLElement) => void,
	): void {
		s.addExtraButton((btn) => {
			btn.setIcon("pencil")
				.setTooltip(
					kind === "array"
						? t("GENERATOR_VIEW_TOOLTIP_EDIT_ARRAY")
						: t("GENERATOR_VIEW_TOOLTIP_EDIT_OBJECT"),
				)
				.onClick(() => this.openJsonEditorModal(opt, target));
		});
		let errorEl: HTMLElement | null = null;
		const clearError = (inputEl: HTMLTextAreaElement) => {
			inputEl.removeClass("is-invalid");
			inputEl.removeAttribute("aria-invalid");
			inputEl.removeAttribute("aria-describedby");
			if (errorEl) {
				errorEl.remove();
				errorEl = null;
			}
		};
		s.addTextArea((text) => {
			text.inputEl.addClass("ioto-tg-json-input");
			text.setPlaceholder(opt.example || "");
			text.setValue(this.jsonDisplayValue(target[opt.name]));
			text.onChange((val) => {
				const result = validateJsonInput(val);
				if (!result.ok) {
					text.inputEl.addClass("is-invalid");
					text.inputEl.setAttribute("aria-invalid", "true");
					if (!errorEl) {
						errorEl = wrapper.createDiv({
							cls: "ioto-tg-field-error",
							text: t("GENERATOR_UI_JSON_INVALID"),
						});
						errorEl.id = `ioto-tg-error-${opt.name}`;
						text.inputEl.setAttribute(
							"aria-describedby",
							errorEl.id,
						);
					}
					return;
				}
				clearError(text.inputEl);
				target[opt.name] = result.value;
				this.markDirty();
			});
			this.registerUpdater(opt, () => {
				text.setValue(this.jsonDisplayValue(target[opt.name]));
			});
			handleFocus(text.inputEl);
		});
	}

	private jsonDisplayValue(value: unknown): string {
		if (value === undefined || value === null || value === "") return "";
		if (typeof value === "string") return value;
		try {
			return JSON.stringify(value, null, 2) ?? "";
		} catch {
			return "";
		}
	}

	private openJsonEditorModal(
		opt: TemplateOption,
		target: SettingsTarget,
	): void {
		const current = target[opt.name];
		const refreshAfterEdit = () => {
			this.controlUpdaters.get(opt)?.();
			this.renderRightColumn();
			this.markDirty();
		};
		if (opt.valueType === "array") {
			let data: unknown[] = [];
			if (Array.isArray(current)) {
				data = current;
			} else if (typeof current === "string") {
				try {
					const parsed: unknown = JSON.parse(current);
					if (Array.isArray(parsed)) data = parsed;
				} catch {
					data = [];
				}
			}
			new ArrayEditModal(
				this.app,
				helpTitle(opt),
				data,
				(result: unknown[]) => {
					target[opt.name] = result;
					refreshAfterEdit();
				},
			).open();
			return;
		}
		let data: Record<string, unknown> = {};
		if (isPlainRecord(current)) {
			data = current;
		} else if (typeof current === "string") {
			try {
				const parsed: unknown = JSON.parse(current);
				if (isPlainRecord(parsed)) data = parsed;
			} catch {
				data = {};
			}
		}
		new ObjectEditModal(
			this.app,
			helpTitle(opt),
			data,
			(result: Record<string, unknown>) => {
				target[opt.name] = result;
				refreshAfterEdit();
			},
		).open();
	}

	private renderSwitchersField(
		wrapper: HTMLElement,
		s: Setting,
		opt: TemplateOption,
		target: SettingsTarget,
		handleFocus: (el: HTMLElement) => void,
	): void {
		const listContainer = wrapper.createDiv({
			cls: "switcher-array-list-container ioto-tg-switcher-list",
		});
		let items = this.ensureSwitcherItems(opt, target);
		const readItems = () => items;

		const renderList = () => {
			listContainer.empty();
			const current = readItems();
			if (current.length === 0) {
				listContainer.createDiv({
					cls: "ioto-tg-switcher-empty",
					text: t("GENERATOR_UI_NO_ITEMS"),
				});
				return;
			}
			current.forEach((item, index) => {
				const row = listContainer.createDiv({
					cls: "switcher-array-row ioto-tg-switcher-row",
				});
				// 地图定位契约：序号与地图 `#n` 同口径（1 起），模板存原文
				row.dataset.iotoTgRule = String(index + 1);
				row.dataset.iotoTgTemplate =
					typeof item.template === "string" ? item.template : "";
				row.dataset.iotoTgSetting = opt.name;

				const matchInput = new TextComponent(row);
				matchInput.inputEl.addClass(
					"ioto-tg-switcher-input",
					"ioto-tg-switcher-match",
				);
				matchInput.setPlaceholder(t("FULL_OR_PARTIAL_FOLDER_NAME"));
				matchInput.setValue(
					typeof item.match === "string" ? item.match : "",
				);
				matchInput.onChange((val) => {
					item.match = val;
					this.markDirty();
				});
				handleFocus(matchInput.inputEl);

				let templateInput: TextComponent | null = null;
				const prefixBtn = new ButtonComponent(row);
				prefixBtn.buttonEl.addClass(
					"ioto-tg-btn",
					"ioto-tg-btn-small",
					"ioto-tg-switcher-prefix",
				);
				prefixBtn.setButtonText(t("GENERATOR_UI_PREFIX"));
				prefixBtn.onClick(() => {
					const prefix = this.userPrefix();
					const match =
						typeof item.match === "string" ? item.match : "";
					item.template = prefix
						? `${prefix}-TP-${t(this.usage)}-${match}`
						: `TP-${t(this.usage)}-${match}`;
					const value = String(item.template);
					templateInput?.setValue(value);
					row.dataset.iotoTgTemplate = value;
					this.markDirty();
				});

				templateInput = new TextComponent(row);
				templateInput.inputEl.addClass(
					"ioto-tg-switcher-input",
					"ioto-tg-switcher-template",
				);
				templateInput.setPlaceholder(t("TEMPLATE_FILE_NAME"));
				templateInput.setValue(
					typeof item.template === "string" ? item.template : "",
				);
				templateInput.onChange((val) => {
					item.template = val;
					row.dataset.iotoTgTemplate = val;
					this.markDirty();
				});
				handleFocus(templateInput.inputEl);

				const fileBtn = new ButtonComponent(row);
				fileBtn.buttonEl.addClass(
					"ioto-tg-icon-btn",
					"ioto-tg-switcher-file",
				);
				fileBtn.setIcon("file");
				fileBtn.setTooltip(t("GENERATOR_UI_CHOOSE_FILE"));
				fileBtn.onClick(() => {
					new FilePickerModal(
						this.app,
						(selectedFile) => {
							item.template = selectedFile.basename;
							templateInput?.setValue(selectedFile.basename);
							row.dataset.iotoTgTemplate =
								selectedFile.basename;
							this.markDirty();
						},
						{
							roots: this.resolveSearchRoots(),
							includes: [t(this.usage)],
						},
					).open();
				});

				const delBtn = new ButtonComponent(row);
				delBtn.buttonEl.addClass(
					"ioto-tg-icon-btn",
					"ioto-tg-switcher-delete",
				);
				delBtn.setIcon("trash");
				delBtn.setTooltip(t("GENERATOR_UI_DELETE"));
				delBtn.onClick(() => {
					const currentItems = readItems();
					currentItems.splice(index, 1);
					renderList();
					this.markDirty();
				});
			});
		};

		s.addButton((btn) => {
			btn.buttonEl.addClass("ioto-tg-btn", "ioto-tg-btn-small");
			btn.setButtonText(t("GENERATOR_UI_ADD_ITEM"))
				.setIcon("plus")
				.onClick(() => {
					readItems().push({ match: "", template: "" });
					renderList();
					this.markDirty();
				});
		});

		this.registerUpdater(opt, () => {
			items = this.ensureSwitcherItems(opt, target);
			renderList();
		});
		renderList();
	}

	private ensureSwitcherItems(
		opt: TemplateOption,
		target: SettingsTarget,
	): Record<string, unknown>[] {
		const current = target[opt.name];
		if (Array.isArray(current)) {
			return current as Record<string, unknown>[];
		}
		const def: unknown = opt.defaultValue;
		const created: Record<string, unknown>[] = Array.isArray(def)
			? (cloneJson(def) as Record<string, unknown>[])
			: [];
		target[opt.name] = created;
		return created;
	}

	private setActiveOption(opt: TemplateOption): void {
		if (this.activeOption === opt) return;
		this.activeOption = opt;
		this.renderRightColumn();
	}

	private addFocusListener(el: HTMLElement, opt: TemplateOption): void {
		el.addEventListener("focus", () => this.setActiveOption(opt));
		el.addEventListener("click", () => this.setActiveOption(opt));
	}

	// ---- 右栏：帮助与总览 ----

	private isDrawerWidth(): boolean {
		const width = this.contentEl.clientWidth;
		return width > 760 && width <= 1000;
	}

	protected renderRightColumn(): void {
		if (!this.rightContainer) return;
		if (this.gridEl) {
			this.gridEl.toggleClass("right-collapsed", this.rightPanelCollapsed);
		}
		this.rightContainer.empty();

		if (this.rightPanelCollapsed) {
			this.rightContainer.addClass("is-collapsed");
			this.rightContainer.removeClass("is-expanded");
			const toggleOnly = this.rightContainer.createEl("button", {
				cls: "help-toggle-only",
				attr: {
					type: "button",
					"aria-label": t("GENERATOR_UI_TOGGLE_HELP"),
					title: t("GENERATOR_UI_TOGGLE_HELP"),
					"aria-expanded": "false",
				},
			});
			setIcon(toggleOnly, "chevrons-left");
			toggleOnly.onclick = () => {
				this.rightPanelCollapsed = false;
				this.renderRightColumn();
				this.persistUiState();
			};
			return;
		}

		this.rightContainer.removeClass("is-collapsed");
		const drawer = this.isDrawerWidth();
		if (drawer) this.rightContainer.addClass("is-expanded");

		const header = this.rightContainer.createDiv({ cls: "help-header" });
		header.createEl("h3", { text: t("GENERATOR_VIEW_DESC_TITLE") });
		const toggle = header.createEl("button", {
			cls: "help-toggle",
			attr: {
				type: "button",
				"aria-label": t("GENERATOR_UI_TOGGLE_HELP"),
				title: t("GENERATOR_UI_TOGGLE_HELP"),
				"aria-expanded": "true",
			},
		});
		setIcon(toggle, drawer ? "chevrons-left" : "chevrons-right");
		toggle.onclick = () => {
			if (this.isDrawerWidth()) {
				const expanded = !this.rightContainer.hasClass("is-expanded");
				this.rightContainer.toggleClass("is-expanded", expanded);
				toggle.setAttribute("aria-expanded", String(expanded));
				setIcon(toggle, expanded ? "chevrons-left" : "chevrons-right");
				return;
			}
			this.rightPanelCollapsed = true;
			this.renderRightColumn();
			this.persistUiState();
		};

		if (this.activeOption) {
			const wrapper = this.rightContainer.createDiv({
				cls: "help-content",
			});
			this.renderHelpContent(wrapper, this.activeOption);
			return;
		}

		const content = this.rightContainer.createDiv({ cls: "help-content" });
		const overviewTitle =
			this.type === "Selector" ? t(this.activeTab) : t(this.type);
		content.createEl("h4", {
			cls: "help-title",
			text: `${overviewTitle} · ${t(this.usage)}`,
		});
		content.createSpan({ cls: "help-badge", text: t(this.type) });
		content.createDiv({
			cls: "help-overview-desc",
			text: this.getOverviewDescription(),
		});
		content.createEl("h5", { text: t("GENERATOR_UI_HELP_TIPS_TITLE") });
		const tips = content.createEl("ul", { cls: "help-tips" });
		tips.createEl("li", { text: t("GENERATOR_UI_HELP_TIP_CLICK") });
		tips.createEl("li", { text: t("GENERATOR_UI_HELP_TIP_AUTOSAVE") });
		tips.createEl("li", { text: t("GENERATOR_UI_HELP_TIP_REQUIRED") });
		content.createEl("h5", {
			text: t("GENERATOR_UI_HELP_SUMMARY_TITLE"),
		});
		const summary = content.createDiv({ cls: "help-summary" });
		this.addSummaryRow(summary, t("GENERATOR_UI_HELP_SUMMARY_TYPE"), t(this.type));
		this.addSummaryRow(summary, t("GENERATOR_UI_HELP_SUMMARY_USAGE"), t(this.usage));
		this.addSummaryRow(
			summary,
			t("GENERATOR_UI_HELP_SUMMARY_FIELDS"),
			String(this.getOptionsForCurrentView().length),
		);
		this.addSummaryRow(
			summary,
			t("GENERATOR_UI_HELP_SUMMARY_SOURCE"),
			this.importedFile
				? this.importedFile.basename
				: t("GENERATOR_UI_NO_TEMPLATE"),
		);
	}

	private getOverviewDescription(): string {
		if (this.type === "Switcher") {
			return t("GENERATOR_UI_TAB_OVERVIEW_SWITCHER");
		}
		return this.activeTab === "Folder"
			? t("GENERATOR_UI_TAB_OVERVIEW_FOLDER")
			: t("GENERATOR_UI_TAB_OVERVIEW_NOTE");
	}

	private addSummaryRow(
		container: HTMLElement,
		label: string,
		value: string,
	): void {
		const row = container.createDiv({ cls: "help-summary-row" });
		row.createSpan({ cls: "help-summary-label", text: label });
		row.createSpan({ cls: "help-summary-value", text: value });
	}

	private renderHelpContent(
		container: HTMLElement,
		opt: TemplateOption,
	): void {
		container.empty();
		container.createEl("h4", { cls: "help-title", text: helpTitle(opt) });
		container.createSpan({ cls: "help-badge", text: t(opt.level) });
		container.createDiv({ cls: "help-key", text: opt.name });
		container.createDiv({ cls: "help-desc", text: opt.description });

		const def: unknown = opt.defaultValue;
		if (def !== undefined && def !== null && def !== "") {
			container.createEl("h5", {
				text: t("GENERATOR_VIEW_DEFAULT_LABEL"),
			});
			const defaultWrap = container.createDiv({
				cls: "help-default-wrap",
			});
			const defText =
				typeof def === "string"
					? def
					: (JSON.stringify(def, null, 2) ?? "");
			defaultWrap.createEl("code", {
				cls: "help-default-value",
				text: defText,
			});
			const resetBtn = defaultWrap.createEl("button", {
				cls: "help-reset-btn",
				attr: {
					type: "button",
					title: t("GENERATOR_VIEW_RESET_TOOLTIP"),
					"aria-label": t("GENERATOR_VIEW_RESET_TOOLTIP"),
				},
			});
			setIcon(resetBtn, "rotate-ccw");
			resetBtn.onclick = () => this.resetOptionToDefault(opt);
		}

		if (opt.example) {
			container.createEl("h5", {
				text: t("GENERATOR_VIEW_EXAMPLE_USAGE_TITLE"),
			});
			container.createEl("pre", {
				cls: "help-example",
				text: opt.example,
			});
		}

		if (opt.imageExplain) {
			const imageUrl = opt.imageExplain;
			container.createEl("h5", {
				text: t("GENERATOR_VIEW_IMAGE_EXPLAIN_TITLE"),
			});
			const img = container.createEl("img", {
				cls: "help-image",
				attr: { src: imageUrl, alt: helpTitle(opt) },
			});
			img.onclick = () => {
				new ImagePreviewModal(this.app, imageUrl).open();
			};
		}
	}

	private resetOptionToDefault(opt: TemplateOption): void {
		const target = this.getTargetForLevel(opt.level);
		const def: unknown = opt.defaultValue;
		if (def === undefined) {
			delete target[opt.name];
		} else {
			target[opt.name] = cloneJson(def);
		}
		this.controlUpdaters.get(opt)?.();
		new Notice(t("GENERATOR_UI_NOTICE_RESET_DONE"));
		this.markDirty();
	}

	// ---- 默认模板 ----

	protected async loadDefaultTemplate(): Promise<void> {
		const templatePath = this.getDefaultTemplatePath(this.type);
		if (!templatePath) {
			new Notice(t("GENERATOR_VIEW_NOTICE_NO_DEFAULT"));
			return;
		}
		try {
			const file = this.app.vault.getAbstractFileByPath(templatePath);
			if (!file || !(file instanceof TFile)) {
				new Notice(
					t("GENERATOR_VIEW_NOTICE_TEMPLATE_NOT_FOUND").replace(
						"${path}",
						templatePath,
					),
				);
				return;
			}
			await this.importTemplate(file);
		} catch (error) {
			new Notice(
				t("GENERATOR_VIEW_NOTICE_LOAD_FAILED").replace(
					"${error}",
					String(error),
				),
			);
		}
	}

	// ---- 预设 ----

	protected openPresetSaveModal(): void {
		const currentSettings: TemplateGeneratorSettings = {
			usage: this.usage,
			for: this.type,
			folderSettings: this
				.folderSettings as Record<string, string>,
			noteSettings: this.noteSettings,
		};
		new PresetSaveModal(
			this.app,
			this.plugin.settings.presets || [],
			currentSettings,
			(preset) => {
				void this.savePreset(preset);
			},
		).open();
	}

	protected openPresetLoadModal(): void {
		new PresetLoadModal(
			this.app,
			this.plugin.settings.presets || [],
			(preset) => {
				void this.loadPreset(preset);
			},
			(presetId) => {
				void this.deletePreset(presetId);
			},
		).open();
	}

	protected async savePreset(preset: ConfigPreset): Promise<void> {
		if (!this.plugin.settings.presets) {
			this.plugin.settings.presets = [];
		}
		this.plugin.settings.presets.push(preset);
		await this.plugin.saveSettings();
	}

	protected async loadPreset(preset: ConfigPreset): Promise<void> {
		if (this.hasUnsavedChanges()) {
			const ok = await this.confirm(
				t("GENERATOR_UI_CONFIRM_LOAD_PRESET_TITLE"),
				t("GENERATOR_UI_CONFIRM_LOAD_PRESET_MESSAGE"),
				t("GENERATOR_UI_CONFIRM_LOAD_PRESET_ACCEPT"),
			);
			if (!ok) return;
		}
		await this.draft.flush();
		this.type = preset.for;
		this.usage = preset.usage;
		this.folderSettings = stripUiConfigFields(
			cloneJson(preset.folderSettings) as SettingsTarget,
		);
		const note = preset.noteSettings
			? (cloneJson(preset.noteSettings) as SettingsTarget)
			: {};
		this.noteSettings = stripUiConfigFields(note);
		this.importedFile = null;
		this.activeTab = "Folder";
		this.activeOption = null;
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
		this.inlineHelpOpenOpt = null;
		this.draft.setSource(null);
		this.refreshLeftState();
		this.renderMiddleColumn();
		this.renderRightColumn();
		// 基线在渲染后取：渲染可能会把缺省数组就地补齐
		this.loadedBaseline = this.snapshotConfig();
		this.markDirty(true);
	}

	protected async deletePreset(presetId: string): Promise<void> {
		if (!this.plugin.settings.presets) return;
		this.plugin.settings.presets = this.plugin.settings.presets.filter(
			(p) => p.id !== presetId,
		);
		await this.plugin.saveSettings();
	}

	/** 导入成功后统一落状态：子类解析成功后调用。 */
	protected applyImportedConfig(params: {
		file: TFile;
		sourceHash: string;
		type: TemplateType;
		usage: Usage;
		folderSettings?: SettingsTarget | null;
		noteSettings?: SettingsTarget | null;
	}): void {
		this.importedFile = params.file;
		this.type = params.type;
		this.usage = params.usage;
		this.folderSettings = params.folderSettings
			? stripUiConfigFields(params.folderSettings)
			: {};
		this.noteSettings = params.noteSettings
			? stripUiConfigFields(params.noteSettings)
			: {};
		this.activeTab = "Folder";
		this.activeOption = null;
		this.loadedBaseline = null;
		this.guideCardDismissed = false;
		this.inlineHelpOpenOpt = null;
		this.draft.setSource({
			path: params.file.path,
			hash: params.sourceHash,
		});
		this.refreshLeftState();
		this.renderMiddleColumn();
		this.renderRightColumn();
		// 基线必须在渲染后取：renderSwitchersField 会把非数组的
		// switchers 就地补成 []，渲染前取会立刻假报脏。
		this.loadedBaseline = this.snapshotConfig();
		this.markDirty(true);
	}
}
