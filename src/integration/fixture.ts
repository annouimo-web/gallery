import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { migrateLocal } from "../storage/agents/local-schema.ts";

export async function database(t: { after(fn: () => Promise<void>): void }) {
    const mf = new Miniflare(convertV4MiniflareOptions({
        modules: true,
        script: "export default {}",
        d1Databases: { DB: "00000000-0000-4000-8000-000000000001" },
    }));
    t.after(() => mf.dispose());
    const db = await mf.getD1Database("DB");
    await migrateLocal(db);
    return db;
}
