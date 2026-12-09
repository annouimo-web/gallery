import type { Collection, Experience, Home, ProgressRecord, ProgressScale, Work, WorkType } from "../../domain/model.ts";

// 只描述本模块实际使用的 D1 binding 方法，便于独立运行本地 D1 测试。
type Value = string | number | null;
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
    if (check(r) !== 1) throw new Error(message);
};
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
        return (await this.select<ExperienceRow>("SELECT * FROM experiences WHERE work_id = ? ORDER BY started_at DESC, id ASC", workId)).map(experience);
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
        changed(await this.write("INSERT INTO collections (id,name,content,archived) VALUES (?,?,?,?)",c.id,c.name,c.content,Number(c.archived)),"未创建清单");
    }
    async updateCollection(c: Collection) {
        changed(await this.write("UPDATE collections SET name=?, content=?, archived=? WHERE id=?",c.name,c.content,Number(c.archived),c.id),"清单不存在");
    }

    private appendHome(workId: string) {
        return this.statement("INSERT INTO home_items (work_id,position) SELECT ?1, COALESCE(MAX(position)+1,0) FROM home_items WHERE true ON CONFLICT(work_id) DO NOTHING",workId);
    }
    async insertStartedExperience(e: Experience) {
        // D1 batch 是同一事务；部分唯一索引防止并发开始重复经历。
        const result = await this.db.batch([
            this.statement("INSERT INTO experiences (id,work_id,started_at,completed,completed_at) VALUES (?,?,?,0,NULL)",e.id,e.workId,e.startedAt),
            this.appendHome(e.workId),
        ]);
        result.forEach(check);
    }
    async completeExperience(id: string, at: string) {
        changed(await this.write("UPDATE experiences SET completed=1, completed_at=? WHERE id=? AND completed=0",at,id),"经历不存在或已完成");
    }
    async insertProgress(r: ProgressRecord, expectedLatest: string | null, scale: ProgressScale) {
        changed(await this.write(
            "INSERT INTO progress_records (id,experience_id,occurred_at,progress) " +
            "SELECT ?2, e.id, ?3, ?4 FROM experiences e JOIN works w ON w.id=e.work_id " +
            "WHERE e.id=?1 AND e.completed=0 AND w.progress_unit=?5 AND w.progress_total IS ?6 AND " +
            latestId + " IS ?7",
            r.experienceId,r.id,r.occurredAt,r.progress,scale.unit,scale.total,expectedLatest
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
        if (a.length===0) {
            if ((await this.getHome()).workIds.length) throw new Error("首页已变化");
            return;
        }
        // 第一条若预期不匹配，则故意触发 position CHECK 失败并回滚；
        // 空首页时第二条不会插入新作品，第三条读取确认。
        const result=await this.db.batch([
            this.statement("UPDATE home_items SET position=CASE WHEN (SELECT json_group_array(work_id) FROM (SELECT work_id FROM home_items ORDER BY position))=?1 THEN position ELSE -1 END WHERE work_id=(SELECT work_id FROM home_items ORDER BY position LIMIT 1)",JSON.stringify(a)),
            this.statement("WITH offset(n) AS MATERIALIZED (SELECT COALESCE(MAX(position),0)+1 FROM home_items) UPDATE home_items SET position=position+(SELECT n FROM offset)"),
            this.statement("UPDATE home_items SET position=(SELECT CAST(key AS INTEGER) FROM json_each(?1) WHERE value=home_items.work_id)",JSON.stringify(b)),
        ]);
        result.forEach(check);
        if (result[2].meta.changes!==b.length) throw new Error("首页已变化");
    }

    // 在同一 D1 批事务读取目录所需的事实，避免多个时刻的数据混合。
    async readCatalog() {
        const result=await this.db.batch([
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
