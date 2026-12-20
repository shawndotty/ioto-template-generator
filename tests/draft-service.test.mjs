import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL("./stubs/obsidian.mjs", import.meta.url).pathname,
	},
});

const { TFile } = await jiti.import("obsidian");
const { DraftController } = await jiti.import("../src/services/draft-service.ts");

function makeHost({ initialDraft, filePath = "Templates/demo.md", fileContent = "content", state } = {}) {
	const files = new Map();
	if (initialDraft?.importedSourcePath) {
		const file = Object.create(TFile.prototype);
		file.path = filePath;
		files.set(filePath, { file, content: fileContent });
	}
	const app = {
		vault: {
			getAbstractFileByPath(path) {
				return files.get(path)?.file ?? null;
			},
			async read(file) {
				return files.get(file.path)?.content ?? "";
			},
		},
	};
	const settings = { generatorDraft: initialDraft };
	let currentState = state ?? {
		type: "Selector",
		usage: "Input",
		activeTab: "Folder",
		folderSettings: {},
		noteSettings: {},
	};
	const saveStates = [];
	const applied = [];
	let saveCalls = 0;
	const host = {
		app,
		settings,
		async save() {
			saveCalls += 1;
		},
		getState() {
			return currentState;
		},
		applyDraft(draft, source) {
			applied.push({ draft, source });
		},
		onSaveStateChange(stateName) {
			saveStates.push(stateName);
		},
	};
	return {
		host,
		applied,
		saveStates,
		getSaveCalls: () => saveCalls,
		setState(next) {
			currentState = next;
		},
	};
}

test("有效草稿在打开时可恢复并匹配来源哈希", async () => {
	const { hashContent } = await jiti.import("../src/models/generator-ui.ts");
	const draft = {
		schemaVersion: 1,
		type: "Selector",
		usage: "Task",
		activeTab: "Note",
		folderSettings: { folderPath: "A" },
		noteSettings: { template: "T" },
		importedSourcePath: "Templates/demo.md",
		importedSourceHash: hashContent("content"),
		editedAt: 55,
	};
	const { host, applied, saveStates } = makeHost({ initialDraft: draft });
	const controller = new DraftController(host);
	await controller.start();
	assert.equal(applied.length, 1);
	assert.deepEqual(applied[0].source, {
		path: "Templates/demo.md",
		hash: hashContent("content"),
	});
	assert.equal(controller.hasDirty(), false);
	assert.deepEqual(saveStates, ["restored"]);
});

test("来源文件哈希不匹配时只恢复表单，不绑定来源", async () => {
	const draft = {
		schemaVersion: 1,
		type: "Selector",
		usage: "Task",
		activeTab: "Note",
		folderSettings: {},
		noteSettings: {},
		importedSourcePath: "Templates/demo.md",
		importedSourceHash: "deadbeef",
		editedAt: 55,
	};
	const { host, applied } = makeHost({ initialDraft: draft });
	const controller = new DraftController(host);
	await controller.start();
	assert.equal(applied.length, 1);
	assert.equal(applied[0].source, null);
});

test("无效草稿被忽略且不会阻塞打开", async () => {
	const { host, applied } = makeHost({
		initialDraft: { schemaVersion: 99 },
	});
	const controller = new DraftController(host);
	await controller.start();
	assert.equal(applied.length, 0);
	assert.equal(controller.hasDirty(), false);
});

test("markDirty + flush 写入草稿并清理状态", async () => {
	const { host, saveStates, getSaveCalls, setState } = makeHost();
	const controller = new DraftController(host);
	await controller.start();

	setState({
		type: "Switcher",
		usage: "Output",
		activeTab: "Folder",
		folderSettings: { switchers: [] },
		noteSettings: {},
	});
	controller.markDirty();
	assert.equal(controller.hasDirty(), true);
	assert.deepEqual(saveStates, ["unsaved"]);

	await controller.flush();
	assert.deepEqual(host.settings.generatorDraft, {
		schemaVersion: 1,
		type: "Switcher",
		usage: "Output",
		activeTab: "Folder",
		folderSettings: { switchers: [] },
		noteSettings: {},
		editedAt: host.settings.generatorDraft.editedAt,
	});
	assert.equal(typeof host.settings.generatorDraft.editedAt, "number");
	assert.equal(controller.hasDirty(), false);
	assert.equal(getSaveCalls(), 1);
	assert.deepEqual(saveStates, ["unsaved", "saving", "saved"]);
});

test("clear 删除草稿并保存", async () => {
	const { host, getSaveCalls } = makeHost();
	const controller = new DraftController(host);
	host.settings.generatorDraft = { schemaVersion: 1 };
	await controller.clear();
	assert.equal("generatorDraft" in host.settings, false);
	assert.equal(getSaveCalls(), 1);
	assert.equal(controller.hasDirty(), false);
});

test("setSource 后 flush 把来源写入草稿", async () => {
	const { host, setState } = makeHost();
	const controller = new DraftController(host);
	await controller.start();
	setState({
		type: "Selector",
		usage: "Custom",
		activeTab: "Folder",
		folderSettings: {},
		noteSettings: {},
	});
	controller.setSource({ path: "Templates/a.md", hash: "abcd1234" });
	controller.markDirty(true);
	await controller.flush();
	assert.equal(host.settings.generatorDraft.importedSourcePath, "Templates/a.md");
	assert.equal(host.settings.generatorDraft.importedSourceHash, "abcd1234");
});
