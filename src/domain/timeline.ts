import type { Experience, ProgressRecord } from "./model.ts";

export function compareId(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
}

function time(value: string | null) {
    const parsed = value === null ? NaN : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function newestFirst(a: number | null, b: number | null) {
    if (a === b) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    return b - a;
}

export function compareProgress(a: ProgressRecord, b: ProgressRecord) {
    return newestFirst(time(a.occurredAt), time(b.occurredAt)) || compareId(a.id, b.id);
}

/** 展示顺序可使用较晚的事实补足未知开始日期；不改写经历的日期。 */
export function experienceTimeline(experiences: readonly Experience[], records: readonly ProgressRecord[]) {
    const earliest = new Map<string, number>();
    for (const record of records) {
        const at = time(record.occurredAt);
        if (at !== null) earliest.set(record.experienceId, Math.min(earliest.get(record.experienceId) ?? at, at));
    }
    const dates = new Map(experiences.map(e => [e.id, time(e.startedAt) ?? earliest.get(e.id) ?? time(e.completedAt)]));
    const date = (e: Experience) => dates.get(e.id) ?? null;
    const ordered = [...experiences].sort((a, b) => newestFirst(date(a), date(b)) || compareId(a.id, b.id));
    return { ordered, date };
}

export { newestFirst };
