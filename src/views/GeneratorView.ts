import { Notice, TFile } from "obsidian";
import type { WorkspaceLeaf } from "obsidian";
import type { TemplateType, Usage } from "../types/types";
import { GENERATOR_VIEW_TYPE } from "../models/constants";
import { hashContent } from "../models/generator-ui";
import { ImportModal } from "../modals/ImportModal";
import { ScriptPreviewModal } from "../modals/ScriptPreviewModal";
import { ScriptEngine } from "../processors/ScriptEngine";
import type { ParseFailure } from "../processors/ScriptEngine";
import { GeneratorViewShell } from "../ui/generator-shell";
import type IOTOTemplateGeneratorPlugin from "../main";
import { t } from "../lang/helpers";
import { IotoSettingsService } from "../services/ioto-settings-services";
import { TemplaterServices } from "../services/templater-services";
import {
	normalizePrefix,
	templateSearchRoots,
} from "../services/template-path-services";
import { pickSwitcherRow } from "../services/template-map/target";
import type { SwitcherTarget } from "../services/template-map/target";

export class GeneratorView extends GeneratorViewShell {
	private targetTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: IOTOTemplateGeneratorPlugin) {
		super(leaf, plugin);
	}

	override getViewType() {
		return GENERATOR_VIEW_TYPE;
	}

	override getDisplayText() {
		return t("GENERATOR_VIEW_TITLE");
	}

	override getIcon() {
		return "package";
	}

	/** 「选择文件」与「导入模板」的扫描根：默认目录 + `<前缀>IOTO`。 */
	protected override resolveSearchRoots(): string[] {
		const iotoSettings = new IotoSettingsService(this.app);
		return templateSearchRoots({
			templaterRoot:
				new TemplaterServices(this.app).getTemplatesFolder(),
			frameworkRoot: iotoSettings.getFrameworkPath(),
			prefix: normalizePrefix(iotoSettings.getUserTemplatePrefix()),
		});
	}

	protected override openImportModal(): void {
		// 扫描整个 Templater 根（含 MyIOTO / <前缀>IOTO / OB 目录），再按用法与类型收窄
		const templaterRoot = new TemplaterServices(
			this.app,
		).getTemplatesFolder();
		new ImportModal(
			this.app,
			(file) => {
				void this.importTemplate(file);
			},
			{
				roots: templaterRoot ? [templaterRoot] : [],
				includes: [t(this.usage), t(this.type)],
			},
		).open();
	}

	/** 成功载入返回 true；任何失败都已在内部弹过 Notice。 */
	async importTemplate(
		file: TFile,
		expectedType?: TemplateType,
	): Promise<boolean> {
		// 地图入口已由调用方统一确认过，避免重复弹窗
		if (expectedType === undefined && this.hasUnsavedChanges()) {
			const proceed = await this.confirm(
				t("GENERATOR_UI_CONFIRM_IMPORT_TITLE"),
				t("GENERATOR_UI_CONFIRM_IMPORT_MESSAGE"),
				t("GENERATOR_UI_CONFIRM_IMPORT_ACCEPT"),
			);
			if (!proceed) return false;
		}
		if (this.hasUnsavedChanges()) await this.draft.flush();

		let content: string;
		try {
			content = await this.app.vault.read(file);
		} catch (error) {
			// 切换器可能刚被删除/改名，地图手里的 TFile 是旧快照
			console.error(
				"IOTO Template Generator: read failed",
				file.path,
				error,
			);
			new Notice(
				t("MAP_EDIT_READ_FAILED", {
					file: file.basename,
					error: String(error),
				}),
			);
			return false;
		}

		let ok = false;

		// 提取公共逻辑
		const applyResult = (result: {
			usage?: Usage;
			type?: TemplateType;
			folderSettings?: Record<string, unknown> | null;
			noteSettings?: Record<string, unknown> | null;
			failure?: ParseFailure | null;
		}) => {
			if (result.failure) {
				// 失败时完全不动表单：半份配置比空配置更难排查
				console.error(
					"IOTO Template Generator: import failed",
					file.path,
					result.failure,
				);
				new Notice(
					t("GENERATOR_VIEW_NOTICE_IMPORT_FAILED", {
						file: file.basename,
						reason: this.describeImportFailure(result.failure),
					}),
				);
				return;
			}
			if (result.usage && result.type) {
				// 只有整份配置可用时才认领，避免失败后「生成」误覆盖刚创建的切换器
				new Notice(
					t("GENERATOR_VIEW_NOTICE_IMPORTED").replace(
						"${file}",
						file.basename,
					),
				);
				this.applyImportedConfig({
					file,
					sourceHash: hashContent(content),
					type: result.type,
					usage: result.usage,
					folderSettings: result.folderSettings ?? null,
					noteSettings: result.noteSettings ?? null,
				});
				ok = true;
			} else {
				new Notice(t("GENERATOR_VIEW_NOTICE_NO_PLATFORM"));
			}
		};

		// 自动导入的新文件由调用方声明类型；手动导入不传，
		// 仍按当前页签解析，跨类型导入继续显式失败（V262 有意设计）
		switch (expectedType ?? this.type) {
			case "Selector": {
				const result = ScriptEngine.parseSelector(
					content,
					this.buildImportStubs(),
				);
				applyResult({
					usage: result.usage ?? undefined,
					type: result.type ?? undefined,
					folderSettings: result.folderSettings as
						| Record<string, unknown>
						| null
						| undefined,
					noteSettings: result.noteSettings as
						| Record<string, unknown>
						| null
						| undefined,
					failure: result.failure,
				});
				break;
			}
			case "Switcher": {
				const switcherResult = ScriptEngine.parseSwitcher(content);
				applyResult({
					usage: switcherResult.usage ?? undefined,
					type: switcherResult.type ?? undefined,
					folderSettings: switcherResult.folderSettings as
						| Record<string, unknown>
						| null
						| undefined,
				});
				break;
			}
			default:
				break;
		}

		return ok;
	}

	/** 导入时的求值桩：ioto-settings 的全部设置 + 选择器脚本里的局部量。 */
	private buildImportStubs(): Record<string, unknown> {
		const pluginHost = this.app as unknown as {
			plugins?: {
				plugins?: Record<
					string,
					{ settings?: Record<string, unknown> }
				>;
			};
		};
		const settings: Record<string, unknown> =
			pluginHost.plugins?.plugins?.["ioto-settings"]?.settings ?? {};
		return {
			...settings,
			switcherTemplate: "",
			selectedText: "",
			activeFileBaseName: "",
			currentFolderPath: "",
			isInTaskFolder: false,
			onlyUseDateType: true,
			tR: "",
			ml: { t: (key: string) => key },
			tp: {
				file: { selection: () => "", folder: () => "", title: "" },
				config: { active_file: { basename: "" } },
				user: {},
			},
			app: {},
		};
	}

	private describeImportFailure(failure: ParseFailure): string {
		switch (failure.code) {
			case "missing-identifier":
				return t("GENERATOR_VIEW_IMPORT_REASON_MISSING_VARIABLE", {
					name: failure.detail ?? "",
				});
			case "missing-folder-settings":
				return t("GENERATOR_VIEW_IMPORT_REASON_NO_FOLDER");
			case "unbalanced":
				return t("GENERATOR_VIEW_IMPORT_REASON_UNBALANCED");
			default:
				return t("GENERATOR_VIEW_IMPORT_REASON_EVAL");
		}
	}

	/** 表单重建后按目标行滚动 + 短暂高亮；找不到就整块回退。 */
	focusSwitcherTarget(target: SwitcherTarget): void {
		// 放在 rAF 里：block: "center" 需要布局完成，leaf 刚 reveal 时首帧可能没有几何。
		window.requestAnimationFrame(() => {
			const rows = Array.from(
				this.middleContainer.querySelectorAll<HTMLElement>(
					".switcher-array-row",
				),
			);
			let el: HTMLElement | null = null;

			if (target.ruleIndex === null) {
				el = this.middleContainer.querySelector(
					'[data-ioto-tg-setting="defaultTemplate"]',
				);
			} else {
				const picked = pickSwitcherRow(
					rows.map((row) => ({
						index: Number(row.dataset.iotoTgRule ?? 0),
						template: row.dataset.iotoTgTemplate ?? "",
					})),
					target,
				);
				if (picked) {
					el = this.middleContainer.querySelector(
						`.switcher-array-row[data-ioto-tg-rule="${picked.index}"]`,
					);
				}
			}

			if (el) {
				el.scrollIntoView({ block: "center", inline: "nearest" });
				this.flashTarget([el]);
				return;
			}

			// 整块回退：Setting 头 + 全部规则行（或 defaultTemplate 那一格）
			const block =
				target.ruleIndex === null
					? Array.from(
							this.middleContainer.querySelectorAll<HTMLElement>(
								'[data-ioto-tg-setting="defaultTemplate"]',
							),
						)
					: Array.from(
							this.middleContainer.querySelectorAll<HTMLElement>(
								'[data-ioto-tg-setting="switchers"]',
							),
						);
			block[0]?.scrollIntoView({ block: "center", inline: "nearest" });
			this.flashTarget(block);
			new Notice(
				t("MAP_EDIT_NOT_FOUND", {
					rule: String(target.ruleIndex ?? 0),
				}),
			);
		});
	}

	private flashTarget(els: HTMLElement[]): void {
		if (this.targetTimer !== null) window.clearTimeout(this.targetTimer);
		els.forEach((el) => el.addClass("is-ioto-tg-target"));
		this.targetTimer = window.setTimeout(() => {
			els.forEach((el) => el.removeClass("is-ioto-tg-target"));
			this.targetTimer = null;
		}, 1500);
	}

	protected override generateScript(): void {
		let template = "";
		switch (this.type) {
			case "Selector":
				template = ScriptEngine.generateSelector(
					this.usage,
					this.folderSettings,
					this.noteSettings,
				);
				break;
			case "Switcher":
				template = ScriptEngine.generateSwitcher(
					this.usage,
					this.folderSettings,
				);
				break;
			default:
				break;
		}
		new ScriptPreviewModal(
			this.app,
			this.plugin.settings,
			template,
			this.usage,
			this.type,
			this.importedFile,
			this.folderSettings,
			this.noteSettings,
			() => {
				this.loadedBaseline = this.snapshotConfig();
				void this.draft.clear();
			},
		).open();
	}

	protected override getDefaultTemplatePath(type: TemplateType): string {
		const selectorUsageSettingsMap: Record<
			Usage,
			keyof typeof this.plugin.settings
		> = {
			Input: "defaultInputSelectorPath",
			Output: "defaultOutputSelectorPath",
			Task: "defaultTaskSelectorPath",
			Outcome: "defaultOutcomeSelectorPath",
			Custom: "defaultCustomSelectorPath",
		};

		const switcherUsageSettingsMap: Record<
			Usage,
			keyof typeof this.plugin.settings
		> = {
			Input: "defaultInputSwitcherPath",
			Output: "defaultOutputSwitcherPath",
			Task: "defaultTaskSwitcherPath",
			Outcome: "defaultOutcomeSwitcherPath",
			Custom: "defaultCustomSwitcherPath",
		};

		const key =
			type === "Selector"
				? selectorUsageSettingsMap[this.usage]
				: switcherUsageSettingsMap[this.usage];
		const value: unknown = this.plugin.settings[key];
		return typeof value === "string" ? value.trim() : "";
	}
}
