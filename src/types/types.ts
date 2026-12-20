export type TemplateType = "Selector" | "Switcher";
export type Usage = "Input" | "Output" | "Task" | "Outcome" | "Custom";
export type Level = "Folder" | "Note";
export type ValueType =
	| "string"
	| "boolean"
	| "array"
	| "object"
	| "file"
	| "integer"
	| "path";
declare module "obsidian" {
	interface App {
		commands: {
			executeCommandById(id: string): void;
		};
		plugins: {
			plugins: {
				[key: string]: unknown;
			};
		};
		dom: {
			appContainerEl: HTMLElement;
		};
	}
}
export interface TemplateOption {
	name: string;
	title: string;
	type: TemplateType;
	for: Usage;
	order: number;
	level: Level;
	defaultValue: unknown;
	valueType: ValueType;
	asSelector?: boolean;
	choices?: { label: string; value: unknown }[];
	description: string;
	example?: string;
	imageExplain?: string;
	/** 仅用于代码生成：当表单值等于 defaultValue 时，改写成这段源码表达式 */
	defaultExpression?: string;
}

export interface ConfigPreset {
	id: string;
	name: string;
	usage: Usage;
	for: TemplateType;
	folderSettings: Record<string, string>;
	noteSettings?: Record<string, unknown>;
	createdAt: number;
	updatedAt: number;
}

export interface TemplateGeneratorSettings {
	usage: Usage;
	for: TemplateType;
	folderSettings: Record<string, string>;
	noteSettings?: Record<string, unknown>;
}
