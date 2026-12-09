import type { Collection, Experience, Home, ProgressRecord, Work, WorkType } from "../domain/model.ts";

/** 新增提供完整对象；修改只提供待变更字段（嵌套对象整体替换）；删除提供 ID。 */
export interface Changes<T extends { id: string }> {
    create?: T[];
    update?: (Partial<Omit<T, "id">> & { id: string })[];
    delete?: string[];
}

export const CHANGE_PLAN_FORMAT_VERSION = 1;

/** 声明式业务补丁，不是可执行脚本。未提供的对象或字段保持原值。 */
export interface ChangePlan {
    formatVersion: typeof CHANGE_PLAN_FORMAT_VERSION;
    baseCommit: string; // 所依据的私有备份完整 Git 提交哈希。
    description: string;
    workTypes?: Changes<WorkType>;
    works?: Changes<Work>;
    experiences?: Changes<Experience>;
    progressRecords?: Changes<ProgressRecord>;
    collections?: Changes<Collection>;
    home?: Home; // 完整有序序列；省略则保持现状。
}
