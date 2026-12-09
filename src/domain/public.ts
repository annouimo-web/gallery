import type { Experience, Work } from "./model";

/** 公开端展示真实接触经历；只收录而未接触的作品不公开。 */
export function selectPublicWorks(
    works: readonly Work[],
    experiences: readonly Experience[],
): Work[] {
    const experiencedWorkIds = new Set(experiences.map(experience => experience.workId));
    return works.filter(work => experiencedWorkIds.has(work.id));
}

// 所有公开作品的各段经历均可展示，不受完成与否或私人清单影响。
// 此处只确定作品公开范围，不是完整的公开 API：
// 时间必须在服务端转换为日期，私人清单及仅收录的作品不得进入公开响应。
