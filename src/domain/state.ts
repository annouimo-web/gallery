import type { Experience } from "./model";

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
    return experience.completedAt !== null;
}
