import type { Experience } from "./model";

// 状态是对业务事实的解释，不是另外保存的一组字段。

/** 是否已经有过接触经历；没有经历也可以收录作品。 */
export function hasExperience(
    workId: string,
    experiences: readonly Experience[],
): boolean {
    return experiences.some(experience => experience.workId === workId);
}

/** 结束与否只取决于该段经历的结束事实，不取决于进度或闲置时间。 */
export function isEnded(experience: Experience): boolean {
    return experience.endedAt !== null;
}
