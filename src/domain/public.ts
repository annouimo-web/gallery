import type { Experience, Work } from "./model";

/** 公开列表以作品为单位，按最近一次已知开始经历的时间倒序。
 * 仅收录的作品不公开；记录进度或完成不会改变排列。
 */
export function selectPublicWorks(
    works: readonly Work[],
    experiences: readonly Experience[],
): Work[] {
    const latestStart = new Map<string, number>();
    for (const experience of experiences) {
        // 未知历史日期保留未知，不用完成时间或进度记录替代开始时间。
        const timestamp = experience.startedAt === null ? -Infinity : Date.parse(experience.startedAt);
        const start = Number.isFinite(timestamp) ? timestamp : -Infinity;
        latestStart.set(experience.workId, Math.max(latestStart.get(experience.workId) ?? -Infinity, start));
    }
    return works.filter(work => latestStart.has(work.id)).sort((a, b) => {
        const left = latestStart.get(a.id)!;
        const right = latestStart.get(b.id)!;
        if (left !== right) return left > right ? -1 : 1;
        // 同一时间或均未知时，用稳定 ID 保证顺序确定。
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
}

// 所有公开作品的各段经历均可展示，不受完成与否或私人清单影响。
// 此处只确定作品公开范围和默认排序，不是完整的公开 API：
// 时间必须在服务端转换为日期，私人清单及仅收录的作品不得进入公开响应。
