import { App, Notice, TFile } from "obsidian";
import type { IOTOTemplateGeneratorSettings } from "../settings";
import type { GeneratorDraft, ActiveTab } from "../models/generator-ui";
import {
	hashContent,
	isValidGeneratorDraft,
	isSameDraftSnapshot,
} from "../models/generator-ui";
import type { TemplateType, Usage } from "../types/types";
import { t } from "../lang/helpers";

export type DraftSaveState = "saved" | "unsaved" | "saving" | "restored";

export interface DraftState {
	type: TemplateType;
	usage: Usage;
	activeTab: ActiveTab;
	folderSettings: Record<string, unknown>;
	noteSettings: Record<string, unknown>;
}

export interface DraftSource {
	path: string;
	hash: string;
}

export interface DraftHost<T extends DraftState> {
	app: App;
	settings: IOTOTemplateGeneratorSettings;
	save: () => Promise<void>;
	getState: () => T;
	applyDraft: (draft: GeneratorDraft, source: DraftSource | null) => void;
	onSaveStateChange?: (state: DraftSaveState) => void;
}

const FLUSH_DELAY_MS = 350;

/**
 * 草稿控制器：把生成器表单状态延迟写入插件设置，
 * 重新打开视图时校验并恢复（来源模板需同时通过路径与内容哈希校验）。
 */
export class DraftController<T extends DraftState> {
	private timer: number | null = null;
	private dirty = false;
	private lastSaved = "";
	private source: DraftSource | null = null;

	constructor(private readonly host: DraftHost<T>) {}

	private snapshot(): string {
		return JSON.stringify(this.host.getState());
	}

	async start(): Promise<void> {
		this.lastSaved = this.snapshot();
		const draft = this.host.settings.generatorDraft;
		if (!draft) return;
		if (!isValidGeneratorDraft(draft)) {
			new Notice(t("GENERATOR_UI_NOTICE_DRAFT_INVALID"));
			return;
		}

		const clean = JSON.parse(JSON.stringify(draft)) as GeneratorDraft;

		let source: DraftSource | null = null;
		let sourceMismatch = false;
		if (draft.importedSourcePath) {
			const file = this.host.app.vault.getAbstractFileByPath(
				draft.importedSourcePath,
			);
			if (file instanceof TFile) {
				try {
					const content = await this.host.app.vault.read(file);
					if (draft.importedSourceHash === hashContent(content)) {
						source = {
							path: draft.importedSourcePath,
							hash: draft.importedSourceHash,
						};
					} else {
						sourceMismatch = true;
					}
				} catch {
					sourceMismatch = true;
				}
			} else {
				sourceMismatch = true;
			}
		}

		this.host.applyDraft(clean, source);
		this.source = source;
		this.lastSaved = this.snapshot();
		this.dirty = false;
		this.host.onSaveStateChange?.("restored");
		new Notice(
			sourceMismatch
				? t("GENERATOR_UI_NOTICE_DRAFT_RESTORED_FORM_ONLY")
				: t("GENERATOR_UI_NOTICE_DRAFT_RESTORED"),
		);
	}

	hasDirty(): boolean {
		return this.dirty || !isSameDraftSnapshot(this.lastSaved, this.snapshot());
	}

	markDirty(force = false): void {
		if (!force && isSameDraftSnapshot(this.lastSaved, this.snapshot())) {
			return;
		}
		this.dirty = true;
		this.host.onSaveStateChange?.("unsaved");
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => {
			void this.flush();
		}, FLUSH_DELAY_MS);
	}

	async flush(): Promise<void> {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		if (!this.dirty) return;

		const state = JSON.parse(
			JSON.stringify(this.host.getState()),
		) as DraftState;
		this.host.onSaveStateChange?.("saving");

		const draft: GeneratorDraft = {
			schemaVersion: 1,
			type: state.type,
			usage: state.usage,
			activeTab: state.activeTab,
			folderSettings: state.folderSettings,
			noteSettings: state.noteSettings,
			editedAt: Date.now(),
			...(this.source
				? {
						importedSourcePath: this.source.path,
						importedSourceHash: this.source.hash,
					}
				: {}),
		};
		this.host.settings.generatorDraft = draft;

		try {
			await this.host.save();
		} catch (error) {
			new Notice(
				t("GENERATOR_UI_NOTICE_DRAFT_SAVE_FAILED", {
					error: error instanceof Error ? error.message : String(error),
				}),
			);
			return;
		}

		this.lastSaved = JSON.stringify(state);
		this.dirty = false;
		this.host.onSaveStateChange?.("saved");
	}

	async clear(): Promise<void> {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		this.source = null;
		delete this.host.settings.generatorDraft;
		this.lastSaved = this.snapshot();
		this.dirty = false;
		this.host.onSaveStateChange?.("saved");
		await this.host.save();
	}

	setSource(source: DraftSource | null): void {
		this.source = source;
	}
}
