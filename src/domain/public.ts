import type { Experience, ProgressRecord, ProgressScale, Work } from "./model.ts";

import { compareId, compareProgress, experienceTimeline, newestFirst } from "./timeline.ts";

/** 以各作品最近一段经历的展示时间排序，同一时间使用稳定作品 ID。 */
function publicOrder(works: readonly Work[], experiences: readonly Experience[], records: readonly ProgressRecord[]) {
    const timeline = experienceTimeline(experiences, records);
    const byWork = Map.groupBy(timeline.ordered, e => e.workId);
    const ordered = works.filter(work => byWork.has(work.id)).sort((a, b) =>
        newestFirst(timeline.date(byWork.get(a.id)![0]), timeline.date(byWork.get(b.id)![0])) || compareId(a.id, b.id));
    return { ordered, byWork };
}

export function selectPublicWorks(works: readonly Work[], experiences: readonly Experience[], records: readonly ProgressRecord[] = []) {
    return publicOrder(works, experiences, records).ordered;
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

/** 服务端投影：仅最近的一段经历的摘要；完成仍由明确的完成事实决定。 */
export function summarizePublicWorks(
    works: readonly Work[],
    experiences: readonly Experience[],
    records: readonly ProgressRecord[],
): PublicWorkSummary[] {
    const { ordered, byWork } = publicOrder(works, experiences, records);
    const counts = new Map<string, number>();
    for (const work of ordered) counts.set(work.title, (counts.get(work.title) ?? 0) + 1);
    const byExperience = Map.groupBy(records, r => r.experienceId);
    return ordered.map(work => {
        const group = byWork.get(work.id)!;
        const latest = group[0];
        const completed = latest.completed;
        const record = completed || !work.progressScale ? undefined : [...(byExperience.get(latest.id) ?? [])].sort(compareProgress)[0];
        return {
            id: work.id, title: work.title, typeId: work.typeId,
            ...(counts.get(work.title)! > 1 ? { creator: work.creator, releaseYear: work.releaseYear } : {}),
            progress: record && work.progressScale ? { value: record.progress, scale: { unit: work.progressScale.unit, total: work.progressScale.total } } : null,
            completed,
            previouslyCompleted: group.some(item => item.id !== latest.id && item.completed),
        };
    });
}
