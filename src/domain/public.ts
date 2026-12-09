import type { Experience, ProgressRecord, ProgressScale, Work } from "./model";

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

/** 公开目录的最小数据；不含经历、日期或历史记录。 */
export interface PublicWorkSummary {
    id: string;
    title: string;
    typeId: string;
    creator?: string | null;
    releaseYear?: number | null;
    progress: { value: number; scale: ProgressScale } | null;
    completed: boolean;
    previouslyCompleted: boolean;
}

const timestamp = (value: string | null) => {
    const n = value === null ? NaN : Date.parse(value);
    return Number.isFinite(n) ? n : -Infinity;
};
const newest = <T extends { id: string }>(items: readonly T[], date: (item: T) => string | null): T | undefined =>
    [...items].sort((a, b) => {
        const left = timestamp(date(a)), right = timestamp(date(b));
        return left === right ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : left > right ? -1 : 1;
    })[0];

/** 服务端投影：仅最近开始的一段经历的摘要；完成仍由明确的完成事实决定。 */
export function summarizePublicWorks(
    works: readonly Work[],
    experiences: readonly Experience[],
    records: readonly ProgressRecord[],
): PublicWorkSummary[] {
    const ordered = selectPublicWorks(works, experiences);
    const counts = new Map<string, number>();
    for (const work of ordered) counts.set(work.title, (counts.get(work.title) ?? 0) + 1);
    const byWork = new Map<string, Experience[]>();
    for (const item of experiences) {
        const group = byWork.get(item.workId) ?? [];
        group.push(item); byWork.set(item.workId, group);
    }
    const byExperience = new Map<string, ProgressRecord[]>();
    for (const item of records) {
        const group = byExperience.get(item.experienceId) ?? [];
        group.push(item); byExperience.set(item.experienceId, group);
    }
    return ordered.map(work => {
        const group = byWork.get(work.id)!;
        const latest = newest(group, item => item.startedAt)!;
        const completed = latest.completedAt !== null;
        const record = completed || !latest.progressScale ? undefined : newest(byExperience.get(latest.id) ?? [], item => item.occurredAt);
        return {
            id: work.id, title: work.title, typeId: work.typeId,
            ...(counts.get(work.title)! > 1 ? { creator: work.creator, releaseYear: work.releaseYear } : {}),
            progress: record && latest.progressScale ? { value: record.progress, scale: { unit: latest.progressScale.unit, total: latest.progressScale.total } } : null,
            completed,
            previouslyCompleted: group.some(item => item.id !== latest.id && item.completedAt !== null),
        };
    });
}
