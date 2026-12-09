import { readdir, readFile } from "node:fs/promises";
import { unstable_splitSqlQuery } from "wrangler";
import type { Database } from "./d1.ts";

export async function migrateLocal(db: Database) {
    const path = new URL("../../../migrations/", import.meta.url);
    const migrations = (await readdir(path)).filter(name => name.endsWith(".sql")).sort();
    for (const migration of migrations) {
        const sql = await readFile(new URL(migration, path), "utf8");
        await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
    }
}
