import { entities, fields } from "../domain/agents/validation.ts";
import type { Collection, Experience, Home, ProgressRecord, Work, WorkType } from "../domain/model.ts";
import { compareProgress, experienceTimeline } from "../domain/timeline.ts";
import { summarizePublicWorks } from "../domain/public.ts";
import { startExperience } from "../domain/state.ts";
import { D1Storage, type Database } from "./agents/d1.ts";

export type { Database } from "./agents/d1.ts";

/** Gallery 的私人业务入口。这里表达日常操作规则，不暴露 SQL 或数据库句柄。 */
export function createGalleryStorage(db: Database) {
    const store = new D1Storage(db);
    const withId = <T extends object>(input: T, shape: Parameters<typeof fields>[1], path: string) => {
        const { id: idValidator, ...inputShape } = shape;
        fields(input, inputShape, path);
        return { ...input, id: id() };
    };
    const now = () => new Date().toISOString();
    const id = () => crypto.randomUUID();
    const requireWork = async (workId: string) => {
        const work = await store.getWork(workId);
        if (!work) throw new Error("作品不存在");
        return work;
    };

    // 首页和详情保留准确的历史顺序；目录与清单仅需要经历事实。
    const readManagement = async (scope: "home" | "work" | "library" | "collection", id?: string) => {
        const data = await store.readManagement(scope, id);
        return {
            ...data,
            experiences: experienceTimeline(data.experiences, data.progressRecords).ordered,
            progressRecords: data.progressRecords.sort(compareProgress),
        };
    };

    return {
        getHomeView: () => readManagement("home"),
        getWorkView: (id: string) => readManagement("work", id),
        getLibraryView: () => readManagement("library"),
        getCollectionView: (id: string) => readManagement("collection", id),
        listCollectionSummaries: () => store.listCollectionSummaries(),
        async getOverview() {
            const { snapshot } = await store.readSnapshot();
            return {
                ...snapshot,
                experiences: experienceTimeline(snapshot.experiences, snapshot.progressRecords).ordered,
                progressRecords: [...snapshot.progressRecords].sort(compareProgress),
            };
        },
        listWorkTypes: () => store.listWorkTypes(),
        listWorks: () => store.listWorks(),
        getWork: (workId: string) => store.getWork(workId),
        listExperiences: (workId: string) => store.listExperiences(workId),
        listProgress: (experienceId: string) => store.listProgress(experienceId),
        getHome: () => store.getHome(),
        listCollections: () => store.listCollections(),

        // 收录与开始分开；作品计量方式在收录时确定。
        async createWorkType(input: Omit<WorkType, "id">): Promise<WorkType> {
            const type = withId(input, entities.workTypes, "workType");
            await store.createWorkType(type);
            return type;
        },
        async createWork(input: Omit<Work, "id">): Promise<Work> {
            const work = withId(input, entities.works, "work");
            await store.createWork(work);
            return work;
        },
        async createCollection(input: Omit<Collection, "id">): Promise<Collection> {
            const collection = withId(input, entities.collections, "collection");
            await store.createCollection(collection);
            return collection;
        },
        updateCollection(collection: Collection) {
            fields(collection, entities.collections, "collection");
            return store.updateCollection(collection);
        },

        // 开始和加入首页是一个不可分割的业务操作。
        async startExperience(workId: string): Promise<Experience> {
            const work = await requireWork(workId);
            const experiences = await store.listExperiences(workId);
            const home = await store.getHome();
            const { experience } = startExperience(work, experiences, home, id(), now());
            await store.insertStartedExperience(experience);
            return experience;
        },

        // 明确完成才写入完成事实；不改变首页。
        async completeExperience(experienceId: string): Promise<void> {
            await store.completeExperience(experienceId, now());
        },

        async recordProgress(experienceId: string, progress: number): Promise<ProgressRecord | null> {
            const experience = await store.getExperience(experienceId);
            if (!experience || experience.completed) throw new Error("没有可记录的未完成经历");
            const work = await requireWork(experience.workId);
            const scale = work.progressScale;
            if (!scale || !Number.isFinite(progress) || progress < 0 ||
                (scale.total !== null && progress > scale.total)) throw new Error("进度超出计量范围");
            const latest = (await store.listProgress(experienceId))[0];
            if (latest?.progress === progress) return null;
            const occurredAt = now();
            if (latest?.occurredAt && latest.occurredAt >= occurredAt)
                throw new Error("记录时间未晚于当前进度，请稍后重试");
            const record = { id: id(), experienceId, occurredAt, progress };
            // 写入时再次验证经历、计量方式与最新记录，避免覆盖并发变化。
            await store.insertProgress(record, latest ?? null, scale);
            return record;
        },

        // 仅撤销指定经历当前最新的指定记录，不能误删其他记录。
        undoProgress: (experienceId: string, recordId: string) => store.undoProgress(experienceId, recordId),

        // 首页手动维护与经历相互独立；已有位置不重复加入。
        addHome: (workId: string) => store.addHome(workId),
        removeHome: (workId: string) => store.removeHome(workId),
        reorderHome: (expected: Home, next: Home) => store.reorderHome(expected, next),

        /** 公开投影只返回允许公开的摘要，绝不返回私人存储对象。 */
        async getPublicCatalog() {
            const { types, works, experiences, records } = await store.readCatalog();
            return { types, works: summarizePublicWorks(works, experiences, records) };
        },
    };
}

export type GalleryStorage = ReturnType<typeof createGalleryStorage>;
