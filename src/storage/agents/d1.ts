import { workReferences } from "../../domain/agents/validation.ts";
import type { Snapshot } from "../../backup/model.ts";
import type { Collection, Experience, Home, ProgressRecord, ProgressScale, Work, WorkType } from "../../domain/model.ts";

// 只描述本模块实际使用的 D1 binding 方法，便于独立运行本地 D1 测试。
export type Value = string | number | null;
type Result<T> = { success: boolean; results: T[] | null; meta: { changes: number } };
interface Statement {
    bind(...values: Value[]): Statement;
    all<T = Record<string, unknown>>(): Promise<Result<T>>;
    run<T = Record<string, unknown>>(): Promise<Result<T>>;
}
export interface Database {
    prepare(sql: string): Statement;
    batch<T = Record<string, unknown>>(statements: Statement[]): Promise<Result<T>[]>;
}

type WorkRow = { id: string; title: string; type_id: string; creator: string | null; release_year: number | null; progress_unit: string | null; progress_total: number | null };
type ExperienceRow = { id: string; work_id: string; started_at: string | null; completed: number; completed_at: string | null };
type ProgressRow = { id: string; experience_id: string; occurred_at: string | null; progress: number };
type CollectionRow = { id: string; name: string; content: string; archived: number };
const work = (r: WorkRow): Work => ({ id:r.id, title:r.title, typeId:r.type_id, creator:r.creator, releaseYear:r.release_year, progressScale:r.progress_unit === null ? null : {unit:r.progress_unit,total:r.progress_total} });
const experience = (r: ExperienceRow): Experience => ({ id:r.id, workId:r.work_id, startedAt:r.started_at, completed:r.completed === 1, completedAt:r.completed_at });
const progress = (r: ProgressRow): ProgressRecord => ({ id:r.id, experienceId:r.experience_id, occurredAt:r.occurred_at, progress:r.progress });
const collection = (r: CollectionRow): Collection => ({ id:r.id, name:r.name, content:r.content, archived:r.archived === 1 });
const rows = <T>(r: Result<T>): T[] => {
    if (!r.success) throw new Error("数据库操作失败");
    return r.results ?? [];
};
const check = (r: Result<unknown>) => {
    if (!r.success) throw new Error("数据库操作失败");
    return r.meta.changes;
};
const changed = (r: Result<unknown>, message: string) => {
    // D1 includes trigger writes in meta.changes. The calling SQL targets at most one business row.
    if (!check(r)) throw new Error(message);
};
const collectionReferencesExist = "NOT EXISTS (SELECT 1 FROM json_each(?) r WHERE NOT EXISTS (SELECT 1 FROM works WHERE id=r.value))";
const latestId = "(SELECT id FROM progress_records WHERE experience_id = ?1 ORDER BY occurred_at DESC, id ASC LIMIT 1)";

export class D1Storage {
    private readonly db: Database;
    constructor(db: Database) { this.db=db; }
    private statement(sql: string, ...values: Value[]) {
        const statement = this.db.prepare(sql);
        return values.length ? statement.bind(...values) : statement;
    }
    private async select<T>(sql: string, ...values: Value[]) {
        return rows(await this.statement(sql, ...values).all<T>());
    }
    private write(sql: string, ...values: Value[]) {
        return this.statement(sql, ...values).run();
    }

    listWorkTypes() { return this.select<WorkType>("SELECT id, name FROM work_types ORDER BY id"); }
    async listWorks() { return (await this.select<WorkRow>("SELECT * FROM works ORDER BY id")).map(work); }
    async getWork(id: string) {
        const r = (await this.select<WorkRow>("SELECT * FROM works WHERE id = ?", id))[0];
        return r ? work(r) : null;
    }
    async listExperiences(workId: string) {
        return (await this.select<ExperienceRow>("SELECT * FROM experiences e WHERE work_id = ? ORDER BY COALESCE(started_at, (SELECT MIN(occurred_at) FROM progress_records WHERE experience_id=e.id), completed_at) DESC, id ASC", workId)).map(experience);
    }
    async getExperience(id: string) {
        const r = (await this.select<ExperienceRow>("SELECT * FROM experiences WHERE id = ?", id))[0];
        return r ? experience(r) : null;
    }
    async listProgress(experienceId: string) {
        return (await this.select<ProgressRow>("SELECT * FROM progress_records WHERE experience_id = ? ORDER BY occurred_at DESC, id ASC", experienceId)).map(progress);
    }
    async getHome(): Promise<Home> {
        return {workIds:(await this.select<{work_id:string}>("SELECT work_id FROM home_items ORDER BY position")).map(r=>r.work_id)};
    }
    async listCollections() { return (await this.select<CollectionRow>("SELECT * FROM collections ORDER BY id")).map(collection); }

    async createWorkType(t: WorkType) {
        changed(await this.write("INSERT INTO work_types (id,name) VALUES (?,?)",t.id,t.name),"未收录类型");
    }
    async createWork(w: Work) {
        changed(await this.write("INSERT INTO works (id,title,type_id,creator,release_year,progress_unit,progress_total) VALUES (?,?,?,?,?,?,?)",
            w.id,w.title,w.typeId,w.creator,w.releaseYear,w.progressScale?.unit??null,w.progressScale?.total??null),"未收录作品");
    }
    async createCollection(c: Collection) {
        changed(await this.write(
            "INSERT INTO collections (id,name,content,archived) SELECT ?,?,?,? WHERE " + collectionReferencesExist,
            c.id,c.name,c.content,Number(c.archived),JSON.stringify(workReferences(c.content)),
        ),"清单包含不存在的作品");
    }
    async updateCollection(c: Collection) {
        changed(await this.write(
            "UPDATE collections SET name=?, content=?, archived=? WHERE id=? AND " + collectionReferencesExist,
            c.name,c.content,Number(c.archived),c.id,JSON.stringify(workReferences(c.content)),
        ),"清单或引用作品不存在");
    }

    private appendHome(workId: string) {
        return this.statement("INSERT INTO home_items (work_id,position) SELECT ?1, COALESCE(MAX(position)+1,0) FROM home_items WHERE true ON CONFLICT(work_id) DO NOTHING",workId);
    }
    async insertStartedExperience(e: Experience) {
        // D1 batch 是同一事务；部分唯一索引防止并发开始重复经历。
        const result = await this.db.batch<unknown>([
            this.statement("INSERT INTO experiences (id,work_id,started_at,completed,completed_at) VALUES (?,?,?,0,NULL)",e.id,e.workId,e.startedAt),
            this.appendHome(e.workId),
        ]);
        result.forEach(check);
    }
    async completeExperience(id: string, at: string) {
        changed(await this.write("UPDATE experiences SET completed=1, completed_at=?1 WHERE id=?2 AND completed=0 AND " +
            "NOT EXISTS (SELECT 1 FROM progress_records WHERE experience_id=?2 AND occurred_at>?1)",at,id),"经历不存在或已完成");
    }
    async insertProgress(r: ProgressRecord, expectedLatest: ProgressRecord | null, scale: ProgressScale) {
        changed(await this.write(
            "INSERT INTO progress_records (id,experience_id,occurred_at,progress) " +
            "SELECT ?2, e.id, ?3, ?4 FROM experiences e JOIN works w ON w.id=e.work_id " +
            "WHERE e.id=?1 AND e.completed=0 AND (e.started_at IS NULL OR e.started_at<=?3) AND w.progress_unit=?5 AND w.progress_total IS ?6 AND " +
            latestId + " IS ?7 AND NOT EXISTS (SELECT 1 FROM progress_records WHERE id=?7 " +
            "AND (occurred_at IS NOT ?8 OR progress IS NOT ?9))",
            r.experienceId,r.id,r.occurredAt,r.progress,scale.unit,scale.total,expectedLatest?.id ?? null,
            expectedLatest?.occurredAt ?? null,expectedLatest?.progress ?? null
        ),"经历、计量或最新进度已变化，请刷新后重试");
    }
    async undoProgress(experienceId: string, recordId: string) {
        changed(await this.write(
            "DELETE FROM progress_records WHERE experience_id=?1 AND id=?2 AND id=" + latestId +
            " AND EXISTS (SELECT 1 FROM experiences WHERE id=?1 AND completed=0)",
            experienceId,recordId
        ),"记录不再是当前未完成经历的最新进度");
    }

    async addHome(workId: string) { check(await this.appendHome(workId).run()); }
    async removeHome(workId: string) { check(await this.write("DELETE FROM home_items WHERE work_id=?",workId)); }
    async reorderHome(expected: Home, next: Home) {
        // 仅重排同一批作品；预期顺序不符时不执行。单条 UPDATE 可能触发唯一约束，
        // 因此使用批事务中的两个阶段，并以确定的 SQL 约束阻止并发覆盖。
        const a=expected.workIds, b=next.workIds;
        if (new Set(a).size!==a.length || new Set(b).size!==b.length ||
            a.length!==b.length || a.some(id=>!b.includes(id))) throw new Error("只能重排现有首页作品");
        const result=await this.db.batch([
            this.statement(
                "UPDATE gallery_revision SET revision = CASE WHEN " +
                "(SELECT json_group_array(work_id) FROM (SELECT work_id FROM home_items ORDER BY position)) = ? " +
                "THEN revision ELSE -1 END WHERE singleton = 1", JSON.stringify(a),
            ),
            this.statement("WITH offset(n) AS MATERIALIZED (SELECT COALESCE(MAX(position),0)+1 FROM home_items) UPDATE home_items SET position=position+(SELECT n FROM offset)"),
            this.statement("UPDATE home_items SET position=(SELECT CAST(key AS INTEGER) FROM json_each(?1) WHERE value=home_items.work_id)",JSON.stringify(b)),
        ]);
        result.forEach(check);
    }

    /** 日常读取仅查询相应页面的事实，不使用完整备份快照。 */
    async readManagement(scope: "home" | "work" | "library" | "collection", id = "") {
        const focused = scope === "home" || scope === "work";
        const where = scope === "home" ? "id IN (SELECT work_id FROM home_items)" : scope === "work" ? "id = ?1" : "1";
        const args = scope === "work" ? [id] : [];
        const selected = "SELECT id FROM works WHERE " + where;
        const [types, works, experiences, records, home, collections] = await this.db.batch<unknown>([
            this.statement("SELECT id,name FROM work_types ORDER BY id"),
            this.statement("SELECT * FROM works WHERE " + where + " ORDER BY id", ...args),
            this.statement("SELECT * FROM experiences WHERE work_id IN (" + selected + ")", ...args),
            focused
                ? this.statement("SELECT * FROM progress_records WHERE experience_id IN (SELECT id FROM experiences WHERE work_id IN (" + selected + "))", ...args)
                : this.statement("SELECT * FROM progress_records WHERE 0"),
            focused
                ? this.statement("SELECT work_id FROM home_items WHERE work_id IN (" + selected + ") ORDER BY position", ...args)
                : this.statement("SELECT work_id FROM home_items WHERE 0"),
            scope === "collection"
                ? this.statement("SELECT * FROM collections WHERE id = ?", id)
                : this.statement("SELECT * FROM collections WHERE 0"),
        ]);
        return {
            workTypes: rows(types as Result<WorkType>),
            works: rows(works as Result<WorkRow>).map(work),
            experiences: rows(experiences as Result<ExperienceRow>).map(experience),
            progressRecords: rows(records as Result<ProgressRow>).map(progress),
            home: { workIds: rows(home as Result<{work_id: string}>).map(item => item.work_id) },
            collections: rows(collections as Result<CollectionRow>).map(collection),
        };
    }

    async listCollectionSummaries() {
        return (await this.select<Omit<CollectionRow, "content">>("SELECT id,name,archived FROM collections ORDER BY id"))
            .map(c => ({ id: c.id, name: c.name, archived: c.archived === 1 }));
    }

    async readSnapshot(): Promise<{ revision: number; snapshot: Snapshot }> {
        const [revision, types, works, experiences, records, home, collections] = await this.db.batch<unknown>([
            this.statement("SELECT revision FROM gallery_revision WHERE singleton = 1"),
            this.statement("SELECT id,name FROM work_types"),
            this.statement("SELECT * FROM works"),
            this.statement("SELECT * FROM experiences"),
            this.statement("SELECT * FROM progress_records"),
            this.statement("SELECT work_id FROM home_items ORDER BY position"),
            this.statement("SELECT * FROM collections"),
        ]);
        return {
            revision: rows(revision as Result<{revision: number}>)[0].revision,
            snapshot: {
                formatVersion: 1,
                workTypes: rows(types as Result<WorkType>),
                works: rows(works as Result<WorkRow>).map(work),
                experiences: rows(experiences as Result<ExperienceRow>).map(experience),
                progressRecords: rows(records as Result<ProgressRow>).map(progress),
                home: { workIds: rows(home as Result<{work_id: string}>).map(item => item.work_id) },
                collections: rows(collections as Result<CollectionRow>).map(collection),
            },
        };
    }

    // 在同一 D1 批事务读取目录所需的事实，避免多个时刻的数据混合。
    async readCatalog() {
        const result=await this.db.batch<unknown>([
            this.statement("SELECT id,name FROM work_types ORDER BY id"),
            this.statement("SELECT * FROM works WHERE EXISTS (SELECT 1 FROM experiences WHERE work_id=works.id) ORDER BY id"),
            this.statement("SELECT * FROM experiences ORDER BY id"),
            this.statement("SELECT * FROM progress_records ORDER BY id"),
        ]);
        return {
            types:rows(result[0] as Result<WorkType>),
            works:rows(result[1] as Result<WorkRow>).map(work),
            experiences:rows(result[2] as Result<ExperienceRow>).map(experience),
            records:rows(result[3] as Result<ProgressRow>).map(progress),
        };
    }
}
