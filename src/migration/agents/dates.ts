import type { LegacyLog, Rules } from "./input.ts";

export interface Evidence { at: string | null; rank: number; reason: string }
const min = Date.parse("1900-01-01T00:00:00.000Z");
const shanghai = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year:"numeric",month:"2-digit",day:"2-digit" });
const noon = (day: string) => {
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) return null;
    const candidate = new Date(day + "T04:00:00.000Z");
    return Number.isFinite(+candidate) && candidate.toISOString().slice(0, 10) === day ? candidate : null;
};

export function evidence(log: LegacyLog, exportedAt: string, override?: NonNullable<Rules["dates"]>[string]): Evidence {
    if (override) return { at: override.at, rank: override.at ? 3 : 0, reason: override.reason };
    if (log.inferred) return { at: null, rank: 0, reason: "旧推断状态或收藏补记使用代用日期，缺少真实日期证据" };
    if (log.logged_at !== null) {
        const at = new Date(log.logged_at);
        if (+at >= min && +at <= Date.parse(exportedAt) && shanghai.format(at) === log.logged_on) {
            return { at: at.toISOString(), rank: 2, reason: "可靠旧毫秒时间" };
        }
        return { at: null, rank: 0, reason: "旧毫秒时间越界或与上海日期不符" };
    }
    const at = noon(log.logged_on);
    if (at && +at >= min && log.logged_on <= shanghai.format(new Date(exportedAt))) {
        return { at: at.toISOString(), rank: 1, reason: "可靠旧日期，采用上海正午" };
    }
    return { at: null, rank: 0, reason: "旧日期无效或越界" };
}
