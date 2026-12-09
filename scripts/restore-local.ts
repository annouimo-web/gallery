import { mkdir, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { decodeSnapshot, restoreEmptyDatabase } from "../src/backup/index.ts";
import { SNAPSHOT_FILES } from "../src/backup/model.ts";
import { migrateLocal } from "../src/storage/agents/local-schema.ts";

const [source, destination, ...rest] = process.argv.slice(2);
if (!source || !destination || rest.length) {
    throw new Error("用法：npm run restore:local -- <固定提交的快照目录> <尚不存在的本地输出目录>");
}
const files = Object.fromEntries(await Promise.all(Object.values(SNAPSHOT_FILES).map(async path =>
    [path, await readFile(join(source, path), "utf8")])));
const snapshot = decodeSnapshot(files);
const path = resolve(destination);
await mkdir(path);
const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: "export default {}",
    d1Databases: { DB: "00000000-0000-4000-8000-000000000001" },
    d1Persist: path,
}));
try {
    const db = await mf.getD1Database("DB");
    await migrateLocal(db);
    await restoreEmptyDatabase(db, snapshot);
    console.log(`已恢复到独立 Miniflare D1 并核实快照：${path}`);
} finally {
    await mf.dispose();
}
