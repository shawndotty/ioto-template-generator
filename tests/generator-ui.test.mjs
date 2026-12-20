import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	USAGES,
	TEMPLATE_TYPES,
	USAGE_ABBREVIATIONS,
	TYPE_ABBREVIATIONS,
	usageAbbreviation,
	typeAbbreviation,
	isUsageActive,
	collapseKey,
	helpTitle,
	isRequiredOption,
	isUiConfigKey,
	stripUiConfigFields,
	validateJsonInput,
	isPlainRecord,
	cloneJson,
	isValidGeneratorDraft,
	isSameDraftSnapshot,
	hashContent,
} = await jiti.import("../src/models/generator-ui.ts");

test("折叠态用法缩写均为两字符且互相唯一", () => {
	const abbreviations = USAGES.map((usage) => usageAbbreviation(usage));
	assert.equal(abbreviations.length, 5);
	assert.ok(abbreviations.every((abbr) => abbr.length === 2));
	assert.equal(new Set(abbreviations).size, USAGES.length);
	assert.notEqual(usageAbbreviation("Output"), usageAbbreviation("Outcome"));
	assert.equal(Object.keys(USAGE_ABBREVIATIONS).length, 5);
});

test("类型缩写唯一，未知值回退前两个字符", () => {
	const abbreviations = TEMPLATE_TYPES.map((type) => typeAbbreviation(type));
	assert.equal(new Set(abbreviations).size, TEMPLATE_TYPES.length);
	assert.equal(Object.keys(TYPE_ABBREVIATIONS).length, 2);
	assert.equal(typeAbbreviation("UnknownType"), "Un");
	assert.equal(usageAbbreviation("Whatever"), "Wh");
});

test("用法激活态按类型与用法精确匹配", () => {
	assert.equal(isUsageActive("Selector", "Input", "Selector", "Input"), true);
	assert.equal(isUsageActive("Selector", "Output", "Selector", "Input"), false);
	assert.equal(isUsageActive(null, "Input", "Selector", "Input"), false);
	assert.equal(isUsageActive("Selector", undefined, "Selector", "Input"), false);
});

test("折叠 key 区分作用域", () => {
	assert.equal(collapseKey("Selector", "Input"), "Selector::Input");
	assert.notEqual(collapseKey("Selector", "Input"), collapseKey("Switcher", "Input"));
	assert.notEqual(collapseKey("folder", "Basic"), collapseKey("note", "Basic"));
});

test("帮助标题优先可读标题，必填字段判定按字段名", () => {
	assert.equal(helpTitle({ title: "Readable", name: "internal" }), "Readable");
	assert.equal(helpTitle({ name: "internal" }), "internal");
	assert.equal(isRequiredOption({ name: "template" }), true);
	assert.equal(isRequiredOption({ name: "defaultTemplate" }), true);
	assert.equal(isRequiredOption({ name: "other" }), false);
});

test("UI 脏字段判定与清理不修改原对象", () => {
	const source = {
		keep: "value",
		_uiState: true,
		"!legacy": 1,
		nested: { untouched: true },
	};
	assert.equal(isUiConfigKey("_anything"), true);
	assert.equal(isUiConfigKey("!anything"), true);
	assert.equal(isUiConfigKey("normal"), false);
	const cleaned = stripUiConfigFields(source);
	assert.deepEqual(cleaned, { keep: "value", nested: { untouched: true } });
	assert.ok("_uiState" in source);
	assert.ok("!legacy" in source);
});

test("JSON 输入校验返回解析结果，非法输入返回 ok=false", () => {
	const ok = validateJsonInput('["a", 1]');
	assert.equal(ok.ok, true);
	assert.deepEqual(ok.value, ["a", 1]);
	const bad = validateJsonInput("{not valid");
	assert.equal(bad.ok, false);
	assert.equal(bad.value, undefined);
});

test("草稿结构校验覆盖必填字段与非法值", () => {
	const valid = {
		schemaVersion: 1,
		type: "Selector",
		usage: "Output",
		activeTab: "Note",
		folderSettings: {},
		noteSettings: { template: "x" },
		editedAt: 123,
	};
	assert.equal(isValidGeneratorDraft(valid), true);
	assert.equal(isValidGeneratorDraft(null), false);
	assert.equal(isValidGeneratorDraft([]), false);
	assert.equal(isValidGeneratorDraft({ ...valid, schemaVersion: 2 }), false);
	assert.equal(isValidGeneratorDraft({ ...valid, type: "Other" }), false);
	assert.equal(isValidGeneratorDraft({ ...valid, usage: "Unknown" }), false);
	assert.equal(isValidGeneratorDraft({ ...valid, activeTab: "Other" }), false);
	assert.equal(isValidGeneratorDraft({ ...valid, folderSettings: [] }), false);
	assert.equal(isValidGeneratorDraft({ ...valid, editedAt: "123" }), false);
});

test("快照比较：空快照不等价，其余按字符串严格相等", () => {
	assert.equal(isSameDraftSnapshot("", ""), false);
	assert.equal(isSameDraftSnapshot("a", "a"), true);
	assert.equal(isSameDraftSnapshot("a", "b"), false);
});

test("纯对象判定与 JSON 克隆", () => {
	assert.equal(isPlainRecord({}), true);
	assert.equal(isPlainRecord([]), false);
	assert.equal(isPlainRecord(null), false);
	assert.equal(isPlainRecord("x"), false);
	const original = { a: [1, { b: true }] };
	const cloned = cloneJson(original);
	assert.deepEqual(cloned, original);
	assert.notEqual(cloned.a, original.a);
});

test("内容哈希稳定且对内容变化敏感", () => {
	const a = hashContent("folderSettings = {}\n");
	const b = hashContent("folderSettings = {}\n");
	const c = hashContent("folderSettings = { x = 1 }\n");
	assert.equal(a, b);
	assert.equal(a.length, 8);
	assert.notEqual(a, c);
});
