import type { TemplateType, Usage } from "../types/types";

export type ActiveTab = "Folder" | "Note";

export interface GeneratorDraft {
	schemaVersion: 1;
	type: TemplateType;
	usage: Usage;
	activeTab: ActiveTab;
	folderSettings: Record<string, unknown>;
	noteSettings: Record<string, unknown>;
	importedSourcePath?: string;
	importedSourceHash?: string;
	editedAt: number;
}

export interface JsonValidationResult {
	ok: boolean;
	value?: unknown;
}

export const USAGES: Usage[] = [
	"Input",
	"Output",
	"Task",
	"Outcome",
	"Custom",
];

export const TEMPLATE_TYPES: TemplateType[] = ["Selector", "Switcher"];

/** 折叠态用法列表使用的两字符缩写，保证 Output / Outcome 可区分。 */
export const USAGE_ABBREVIATIONS: Record<Usage, string> = {
	Input: "In",
	Output: "Ou",
	Task: "Ta",
	Outcome: "Oc",
	Custom: "Cu",
};

export const TYPE_ABBREVIATIONS: Record<TemplateType, string> = {
	Selector: "Se",
	Switcher: "Sw",
};

export function usageAbbreviation(usage: string): string {
	return USAGE_ABBREVIATIONS[usage as Usage] ?? usage.slice(0, 2);
}

export function typeAbbreviation(type: string): string {
	return TYPE_ABBREVIATIONS[type as TemplateType] ?? type.slice(0, 2);
}

export function isUsageActive(
	itemType: string | null | undefined,
	itemUsage: string | null | undefined,
	type: string,
	usage: string,
): boolean {
	return itemType === type && itemUsage === usage;
}

/** 折叠状态作用域 key：`scope::name`，设置页分组与列表分组互不串台。 */
export function collapseKey(scope: string, name: string): string {
	return `${scope}::${name}`;
}

/** 帮助标题与表单标题同口径：优先可读标题，退回内部字段名。 */
export function helpTitle(opt: { title?: string; name: string }): string {
	return opt.title || opt.name;
}

export function isRequiredOption(opt: { name: string }): boolean {
	return opt.name === "template" || opt.name === "defaultTemplate";
}

export function isUiConfigKey(key: string): boolean {
	return key.startsWith("_") || key.startsWith("!");
}

/** 清理旧预设/草稿里混入的 UI 脏字段（`_` / `!` 前缀键），不修改原对象。 */
export function stripUiConfigFields<T extends Record<string, unknown>>(
	map: T,
): T {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(map)) {
		if (!isUiConfigKey(key)) result[key] = value;
	}
	return result as T;
}

export function validateJsonInput(text: string): JsonValidationResult {
	try {
		return { ok: true, value: JSON.parse(text) as unknown };
	} catch {
		return { ok: false };
	}
}

export function isPlainRecord(
	value: unknown,
): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function cloneJson<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

export function isValidGeneratorDraft(draft: unknown): draft is GeneratorDraft {
	if (!isPlainRecord(draft)) return false;
	return (
		draft.schemaVersion === 1 &&
		(draft.type === "Selector" || draft.type === "Switcher") &&
		typeof draft.usage === "string" &&
		(USAGES as string[]).includes(draft.usage) &&
		(draft.activeTab === "Folder" || draft.activeTab === "Note") &&
		isPlainRecord(draft.folderSettings) &&
		isPlainRecord(draft.noteSettings) &&
		typeof draft.editedAt === "number"
	);
}

/** 草稿快照比较：两个快照字符串等价即视为未变化。 */
export function isSameDraftSnapshot(
	previous: string,
	current: string,
): boolean {
	return previous !== "" && previous === current;
}

/** FNV-1a 32 位哈希：用于判断草稿绑定的来源模板是否仍与当前文件一致。 */
export function hashContent(content: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < content.length; i++) {
		hash ^= content.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}
