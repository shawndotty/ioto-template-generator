import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { moduleCache: false });
const LOCALE_DIR = fileURLToPath(new URL("../src/lang/locale/", import.meta.url));

function discoverLocaleNames() {
	return readdirSync(LOCALE_DIR)
		.filter((name) => name.endsWith(".ts"))
		.map((name) => name.replace(/\.ts$/, ""))
		.filter((name) => name !== "index")
		.sort();
}

async function loadDictionary(name) {
	const mod = await jiti.import(path.join(LOCALE_DIR, `${name}.ts`));
	return mod.default ?? mod;
}

const names = discoverLocaleNames();

test("至少发现两本词典，且包含 helpers 登记的三个", () => {
	assert.ok(names.length >= 2, `语言词典过少: ${names.join(", ")}`);
	for (const expected of ["en", "zh-cn", "zh-tw"]) {
		assert.ok(names.includes(expected), `缺少语言词典: ${expected}`);
	}
});

test("英文基准词典没有空值或非字符串值", async () => {
	const en = await loadDictionary("en");
	const entries = Object.entries(en);
	assert.ok(entries.length > 0, "英文词典不应为空");
	for (const [key, value] of entries) {
		assert.equal(typeof value, "string", `en: ${key} 应为字符串`);
		assert.notEqual(value.trim(), "", `en: ${key} 不应为空`);
	}
});

test("非英文词典是英文词典的子集，且无空值或非字符串值", async () => {
	const en = await loadDictionary("en");
	const enKeys = new Set(Object.keys(en));

	for (const name of names) {
		if (name === "en") continue;
		const dict = await loadDictionary(name);
		const extra = Object.keys(dict).filter((key) => !enKeys.has(key));
		assert.deepEqual(extra, [], `${name} 存在英文词典里没有的 key`);

		for (const [key, value] of Object.entries(dict)) {
			assert.equal(typeof value, "string", `${name}: ${key} 应为字符串`);
			assert.notEqual(value.trim(), "", `${name}: ${key} 不应为空`);
		}
	}
});
