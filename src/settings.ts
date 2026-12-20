import { App, PluginSettingTab, Setting, setIcon } from "obsidian";
import IOTOTemplateGenerator from "./main";
import { ConfigPreset, TemplateType } from "./types/types";
import { t } from "./lang/helpers";
import { TabbedSettings, resetTabInstanceCounter } from "ui/tabbed-settings";
import { FolderPickerModal } from "ui/pickers/folder-picker";
import { FilePickerModal } from "ui/pickers/file-picker";
import { USAGES, collapseKey } from "./models/generator-ui";
import type { GeneratorDraft } from "./models/generator-ui";

export interface IOTOTemplateGeneratorSettings {
	mySetting: string;
	presets: ConfigPreset[];
	defaultInputSelectorPath: string;
	defaultOutputSelectorPath: string;
	defaultTaskSelectorPath: string;
	defaultOutcomeSelectorPath: string;
	defaultCustomSelectorPath: string;
	defaultInputSwitcherPath: string;
	defaultOutputSwitcherPath: string;
	defaultTaskSwitcherPath: string;
	defaultOutcomeSwitcherPath: string;
	defaultCustomSwitcherPath: string;
	selectorFolderPath: string;
	switcherFolderPath: string;
	noteTemplatesFolderPath: string;
	generatorDraft?: GeneratorDraft;
}

export const DEFAULT_SETTINGS: IOTOTemplateGeneratorSettings = {
	mySetting: "default",
	presets: [],
	defaultInputSelectorPath: "",
	defaultOutputSelectorPath: "",
	defaultTaskSelectorPath: "",
	defaultOutcomeSelectorPath: "",
	defaultCustomSelectorPath: "",
	defaultInputSwitcherPath: "",
	defaultOutputSwitcherPath: "",
	defaultTaskSwitcherPath: "",
	defaultOutcomeSwitcherPath: "",
	defaultCustomSwitcherPath: "",
	selectorFolderPath: "",
	switcherFolderPath: "",
	noteTemplatesFolderPath: "",
};

export class SettingTab extends PluginSettingTab {
	plugin: IOTOTemplateGenerator;
	/** 设置页默认模板分组展开状态（仅内存，默认折叠）。 */
	private readonly expandedGroups = new Set<string>();

	private readonly seletorSettingsMap = new Map<
		string,
		keyof IOTOTemplateGeneratorSettings
	>([
		["Input", "defaultInputSelectorPath"],
		["Output", "defaultOutputSelectorPath"],
		["Task", "defaultTaskSelectorPath"],
		["Outcome", "defaultOutcomeSelectorPath"],
		["Custom", "defaultCustomSelectorPath"],
	]);

	private readonly switcherSettingsMap = new Map<
		string,
		keyof IOTOTemplateGeneratorSettings
	>([
		["Input", "defaultInputSwitcherPath"],
		["Output", "defaultOutputSwitcherPath"],
		["Task", "defaultTaskSwitcherPath"],
		["Outcome", "defaultOutcomeSwitcherPath"],
		["Custom", "defaultCustomSwitcherPath"],
	]);

	constructor(app: App, plugin: IOTOTemplateGenerator) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();
		containerEl.addClass("ioto-tg-settings-page");
		resetTabInstanceCounter();

		const tabbedSettings = new TabbedSettings(
			containerEl,
			"ioto-template-generator",
		);

		tabbedSettings.addTab(t("BASIC_SETTINGS"), (content) =>
			this.renderBasicSettings(content),
		);
		tabbedSettings.addTab(t("SETTINGS_SELECTORS_TITLE"), (content) =>
			this.renderSelectorSettings(content),
		);
		tabbedSettings.addTab(t("SETTINGS_SWITCHERS_TITLE"), (content) =>
			this.renderSwitcherSettings(content),
		);
	}

	private renderPathSetting(
		content: HTMLElement,
		params: {
			name: string;
			desc: string;
			placeholder: string;
			value: string;
			onChange: (value: string) => void;
			onPick: (folderPath: string) => void;
		},
	): void {
		new Setting(content)
			.setName(params.name)
			.setDesc(params.desc)
			.setClass("ioto-tg-settings__path-setting")
			.addText((text) =>
				text
					.setPlaceholder(params.placeholder)
					.setValue(params.value)
					.onChange((value) => params.onChange(value)),
			)
			.addButton((btn) =>
				btn
					.setIcon("folder")
					.setTooltip(t("CHOOSE_FOLDER"))
					.onClick(() => {
						new FolderPickerModal(
							this.app,
							(folder) => params.onPick(folder.path),
							["MyIOTO", "Templates", "Templater"],
						).open();
					}),
			);
	}

	private renderBasicSettings(content: HTMLElement): void {
		this.renderPathSetting(content, {
			name: t("SETTINGS_SELECTORS_FOLDER_TITLE"),
			desc: t("SETTINGS_SELECTORS_FOLDER_DESC"),
			placeholder: t("SETTINGS_SELECTORS_FOLDER_PLACEHOLDER"),
			value: this.plugin.settings.selectorFolderPath,
			onChange: (value) => {
				this.plugin.settings.selectorFolderPath = value;
				void this.plugin.saveSettings();
			},
			onPick: (folderPath) => {
				this.plugin.settings.selectorFolderPath = folderPath;
				void this.plugin.saveSettings();
				this.display();
			},
		});

		this.renderPathSetting(content, {
			name: t("SETTINGS_SWITCHERS_FOLDER_TITLE"),
			desc: t("SETTINGS_SWITCHERS_FOLDER_DESC"),
			placeholder: t("SETTINGS_SWITCHERS_FOLDER_PLACEHOLDER"),
			value: this.plugin.settings.switcherFolderPath,
			onChange: (value) => {
				this.plugin.settings.switcherFolderPath = value;
				void this.plugin.saveSettings();
			},
			onPick: (folderPath) => {
				this.plugin.settings.switcherFolderPath = folderPath;
				void this.plugin.saveSettings();
				this.display();
			},
		});

		this.renderPathSetting(content, {
			name: t("SETTINGS_NOTES_TEMPLATES_FOLDER_TITLE"),
			desc: t("SETTINGS_NOTES_TEMPLATES_FOLDER_DESC"),
			placeholder: t("SETTINGS_NOTES_TEMPLATES_FOLDER_PLACEHOLDER"),
			value: this.plugin.settings.noteTemplatesFolderPath,
			onChange: (value) => {
				this.plugin.settings.noteTemplatesFolderPath = value;
				void this.plugin.saveSettings();
			},
			onPick: (folderPath) => {
				this.plugin.settings.noteTemplatesFolderPath = folderPath;
				void this.plugin.saveSettings();
				this.display();
			},
		});
	}

	private getSelectorSetting(templateType: string): string {
		const key = this.seletorSettingsMap.get(templateType);
		if (!key) return "";
		const value: unknown = this.plugin.settings[key];
		return typeof value === "string" ? value : "";
	}

	private setSelectorSetting(templateType: string, value: string): void {
		const key = this.seletorSettingsMap.get(templateType);
		if (key) {
			(this.plugin.settings[key] as string) = value;
		}
	}

	private setSwitcherSetting(templateType: string, value: string): void {
		const key = this.switcherSettingsMap.get(templateType);
		if (key) {
			(this.plugin.settings[key] as string) = value;
		}
	}

	private getSwitcherSetting(templateType: string): string {
		const key = this.switcherSettingsMap.get(templateType);
		if (!key) return "";
		const value: unknown = this.plugin.settings[key];
		return typeof value === "string" ? value : "";
	}

	private renderSelectorSettings(content: HTMLElement): void {
		this.renderDefaultTemplateGroups(content, "Selector");
	}

	private renderSwitcherSettings(content: HTMLElement): void {
		this.renderDefaultTemplateGroups(content, "Switcher");
	}

	private renderDefaultTemplateGroups(
		content: HTMLElement,
		kind: TemplateType,
	): void {
		const titleKey =
			kind === "Selector"
				? "SETTINGS_SELECTORS_DEFAULT_TEMPLATE_TITLE"
				: "SETTINGS_SWITCHERS_DEFAULT_TEMPLATE_TITLE";
		const descKey =
			kind === "Selector"
				? "SETTINGS_SELECTORS_DEFAULT_TEMPLATE_DESC"
				: "SETTINGS_SWITCHERS_DEFAULT_TEMPLATE_DESC";
		const placeholderKey =
			kind === "Selector"
				? "SETTINGS_SELECTORS_DEFAULT_TEMPLATE_PLACEHOLDER"
				: "SETTINGS_SWITCHERS_DEFAULT_TEMPLATE_PLACEHOLDER";

		for (const templateType of USAGES) {
			const groupKey = collapseKey(kind, templateType);
			const expanded = this.expandedGroups.has(groupKey);
			const value =
				kind === "Selector"
					? this.getSelectorSetting(templateType)
					: this.getSwitcherSetting(templateType);

			const group = content.createDiv({
				cls: `ioto-tg-default-group${expanded ? "" : " is-collapsed"}`,
			});
			const header = group.createDiv({
				cls: "ioto-tg-default-group-header",
				attr: {
					role: "button",
					tabindex: "0",
					"aria-expanded": String(expanded),
					"aria-label": t(templateType),
				},
			});
			const title = header.createDiv({
				cls: "ioto-tg-default-group-title",
			});
			const chevron = title.createSpan({
				cls: "ioto-tg-default-group-icon",
			});
			setIcon(chevron, "chevron-right");
			title.createSpan({ text: t(templateType) });
			const summary = header.createSpan({
				cls: "ioto-tg-default-group-summary",
				text: value || t("SETTINGS_NOT_CONFIGURED"),
			});
			if (value) summary.setAttribute("title", value);

			const toggle = () => {
				const nowExpanded = !this.expandedGroups.has(groupKey);
				if (nowExpanded) this.expandedGroups.add(groupKey);
				else this.expandedGroups.delete(groupKey);
				group.toggleClass("is-collapsed", !nowExpanded);
				header.setAttribute("aria-expanded", String(nowExpanded));
			};
			header.onclick = toggle;
			header.onkeydown = (evt: KeyboardEvent) => {
				if (evt.key === "Enter" || evt.key === " ") {
					evt.preventDefault();
					toggle();
				}
			};

			const body = group.createDiv({
				cls: "ioto-tg-default-group-body",
			});
			new Setting(body)
				.setName(`${t(templateType)} · ${t(titleKey)}`)
				.setDesc(t(descKey))
				.setClass("ioto-tg-settings__path-setting")
				.addText((text) =>
					text
						.setPlaceholder(t(placeholderKey))
						.setValue(value)
						.onChange((newValue) => {
							if (kind === "Selector") {
								this.setSelectorSetting(
									templateType,
									newValue,
								);
							} else {
								this.setSwitcherSetting(
									templateType,
									newValue,
								);
							}
							summary.setText(
								newValue || t("SETTINGS_NOT_CONFIGURED"),
							);
							summary.setAttribute("title", newValue);
							void this.plugin.saveSettings();
						}),
				)
				.addButton((btn) =>
					btn
						.setIcon("file")
						.setTooltip(t("GENERATOR_UI_CHOOSE_FILE"))
						.onClick(() => {
							new FilePickerModal(
								this.app,
								(file) => {
									if (kind === "Selector") {
										this.setSelectorSetting(
											templateType,
											file.path,
										);
									} else {
										this.setSwitcherSetting(
											templateType,
											file.path,
										);
									}
									void this.plugin.saveSettings();
									this.display();
								},
								[t(templateType), t(kind)],
							).open();
						}),
				);
		}
	}
}
