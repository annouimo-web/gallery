import type { Experience, Home, Work } from "./model.ts";

// 状态是对业务事实的解释，不是另外保存的一组字段。

/** 是否已经有过接触经历；没有经历也可以收录作品。 */
export function hasExperience(
    workId: string,
    experiences: readonly Experience[],
): boolean {
    return experiences.some(experience => experience.workId === workId);
}

/** 完成只取决于明确的完成记录，不取决于进度、闲置时间或清单。 */
export function isCompleted(experience: Experience): boolean {
    return experience.completed;
}

/** 开始（含再次开始）是一项操作：新增经历，并将作品加入首页，不改变已有顺序。 */
export function startExperience(
    work: Work, experiences: readonly Experience[], home: Home,
    id: string, startedAt: string,
): { experience: Experience; home: Home } {
    if (experiences.some(item => item.workId === work.id && !isCompleted(item)))
        throw new Error("已有未完成的经历");
    if (experiences.some(item => item.id === id))
        throw new Error("经历 ID 已存在");
    return {
        experience: { id, workId: work.id, startedAt, completed: false, completedAt: null },
        home: { workIds: home.workIds.includes(work.id) ? [...home.workIds] : [...home.workIds, work.id] },
    };
}
