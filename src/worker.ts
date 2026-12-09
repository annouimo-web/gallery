import { WorkerEntrypoint } from "cloudflare:workers";
import { createBackup } from "./backup/index.ts";
import { GitHubBackup } from "./backup/agents/github.ts";
import type { Collection, Home, Work, WorkType } from "./domain/model.ts";
import { createMaintenance } from "./maintenance/index.ts";
import type { ChangePlan } from "./maintenance/model.ts";
import { createGalleryStorage } from "./storage/index.ts";

interface GalleryEnv {
    DB: D1Database;
    BACKUP_REPOSITORY: string;
    BACKUP_BRANCH: string;
    BACKUP_TOKEN: string;
    REVIEW_SECRET: string;
}

function backup(env: GalleryEnv) {
    return createBackup(env.DB, new GitHubBackup(env.BACKUP_REPOSITORY, env.BACKUP_BRANCH, env.BACKUP_TOKEN));
}

/** Bind only this entrypoint from the public Website Worker. */
export class GalleryPublic extends WorkerEntrypoint<GalleryEnv> {
    getCatalog() { return createGalleryStorage(this.env.DB).getPublicCatalog(); }
}

/** Bind from the authenticated Website Admin Worker only. */
export class GalleryAdmin extends WorkerEntrypoint<GalleryEnv> {
    getHomeView() { return createGalleryStorage(this.env.DB).getHomeView(); }
    getWorkView(id: string) { return createGalleryStorage(this.env.DB).getWorkView(id); }
    getLibraryView() { return createGalleryStorage(this.env.DB).getLibraryView(); }
    getCollectionView(id: string) { return createGalleryStorage(this.env.DB).getCollectionView(id); }
    listCollectionSummaries() { return createGalleryStorage(this.env.DB).listCollectionSummaries(); }
    getOverview() { return createGalleryStorage(this.env.DB).getOverview(); }
    listWorkTypes() { return createGalleryStorage(this.env.DB).listWorkTypes(); }
    listWorks() { return createGalleryStorage(this.env.DB).listWorks(); }
    getWork(id: string) { return createGalleryStorage(this.env.DB).getWork(id); }
    listExperiences(workId: string) { return createGalleryStorage(this.env.DB).listExperiences(workId); }
    listProgress(experienceId: string) { return createGalleryStorage(this.env.DB).listProgress(experienceId); }
    getHome() { return createGalleryStorage(this.env.DB).getHome(); }
    listCollections() { return createGalleryStorage(this.env.DB).listCollections(); }

    createWorkType(input: Omit<WorkType, "id">) { return createGalleryStorage(this.env.DB).createWorkType(input); }
    createWork(input: Omit<Work, "id">) { return createGalleryStorage(this.env.DB).createWork(input); }
    createCollection(input: Omit<Collection, "id">) { return createGalleryStorage(this.env.DB).createCollection(input); }
    updateCollection(input: Collection) { return createGalleryStorage(this.env.DB).updateCollection(input); }
    startExperience(workId: string) { return createGalleryStorage(this.env.DB).startExperience(workId); }
    completeExperience(id: string) { return createGalleryStorage(this.env.DB).completeExperience(id); }
    recordProgress(id: string, progress: number) { return createGalleryStorage(this.env.DB).recordProgress(id, progress); }
    undoProgress(id: string, recordId: string) { return createGalleryStorage(this.env.DB).undoProgress(id, recordId); }
    addHome(workId: string) { return createGalleryStorage(this.env.DB).addHome(workId); }
    removeHome(workId: string) { return createGalleryStorage(this.env.DB).removeHome(workId); }
    reorderHome(expected: Home, next: Home) { return createGalleryStorage(this.env.DB).reorderHome(expected, next); }

    async backupNow() {
        return { ...await backup(this.env).sync(), backupRepository: this.env.BACKUP_REPOSITORY };
    }
    previewPlan(plan: ChangePlan) {
        return createMaintenance(this.env.DB, backup(this.env), this.env.REVIEW_SECRET).preview(plan);
    }
    async confirmPlan(plan: ChangePlan, confirmation: string) {
        const result = await createMaintenance(this.env.DB, backup(this.env), this.env.REVIEW_SECRET).confirm(plan, confirmation);
        return { ...result, backupRepository: this.env.BACKUP_REPOSITORY };
    }
}

export default {
    async scheduled(_controller: ScheduledController, env: GalleryEnv) {
        await backup(env).sync();
    },
} satisfies ExportedHandler<GalleryEnv>;
