import { array, fields, invalid, object } from "../../domain/agents/validation.ts";

export const types = {
    Book: { id: "book", name: "图书" },
    Textbook: { id: "textbook", name: "教材" },
    Anime: { id: "anime", name: "动画" },
} as const;

export interface LegacyWork {
    id: string;
    title: string;
    creator: string;
    release_year: number | null;
    type: string;
    total_progress: number;
    short_review: string;
    long_review_url: string;
    deleted_at: number | null;
    date_precision: string;
}
export interface LegacyLog {
    id: string;
    work_id: string;
    seq: number;
    round: number;
    event: "both" | "status" | "progress";
    status: "wish" | "reading" | "done" | "paused" | "dropped";
    progress: number;
    total_snapshot: number;
    logged_on: string;
    logged_at: number | null;
    source: "user" | "migration";
    inferred: 0 | 1;
}
export interface LegacyExport {
    source: Record<string, unknown>;
    exportedAt: string;
    schema: unknown[];
    import_batches: unknown[];
    works: LegacyWork[];
    logs: LegacyLog[];
}
export interface Rules {
    units?: Record<string, string>;
    uncertainUnits?: string[];
    dates?: Record<string, { at: string | null; reason: string }>;
    compatibleTotals?: Record<string, number[]>;
    homeWorkIds?: string[];
    keepIncompleteRound?: Record<string, number>;
    splitBefore?: Record<string, string>; // 原日志 ID -> 人工确认的新经历起点及依据
    ignoreProgress?: Record<string, string>; // 原日志 ID -> 不代表实际进度的依据
    confirmations?: { workId: string; round: number; progress: number; confirmedAt: string; reason: string }[];
}

const string = (v: unknown, p: string) => {
    if (typeof v !== "string" || !v.isWellFormed() || v.includes("\0")) invalid(p, "需要文本");
};
const nonempty = (v: unknown, p: string) => {
    string(v, p);
    if (!(v as string).trim()) invalid(p, "需要非空文本");
};
const integer = (v: unknown, p: string) => { if (!Number.isSafeInteger(v)) invalid(p, "需要安全整数"); };
const positive = (v: unknown, p: string) => { integer(v, p); if (Number(v) <= 0) invalid(p, "需要正整数"); };
const numeric = (v: unknown, p: string) => {
    if (typeof v !== "number" || !Number.isFinite(v)) invalid(p, "需要有限数值");
};
const nullable = (f: typeof string) => (v: unknown, p: string) => { if (v !== null) f(v, p); };
const oneOf = (...values: unknown[]) => (v: unknown, p: string) => {
    if (!values.includes(v)) invalid(p, "未知枚举值");
};
export function iso(value: unknown, path: string) {
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid(path, "需要标准 UTC 毫秒时间");
}
const workShape = { id: nonempty, title: nonempty, creator: string, release_year: nullable(integer), type: nonempty,
    total_progress: integer, short_review: string, long_review_url: string, deleted_at: nullable(integer), date_precision: string };
const logShape = { id: nonempty, work_id: nonempty, seq: positive, round: positive,
    event: oneOf("progress", "status", "both"), status: oneOf("wish", "reading", "done", "paused", "dropped"),
    progress: numeric, total_snapshot: integer, logged_on: string, logged_at: nullable(integer),
    source: oneOf("user", "migration"), inferred: oneOf(0, 1) };

export function parseExport(value: unknown): LegacyExport {
    const input = object(value, "export");
    iso(input.exportedAt, "export.exportedAt");
    object(input.source, "export.source");
    const schema = array(input.schema, "export.schema");
    const counts = object(input.counts, "export.counts");
    const columns = object(input.columns, "export.columns");
    for (const table of ["works", "logs", "import_batches"] as const) {
        const rows = array(input[table], table);
        const tableColumns = array(columns[table], "columns." + table);
        if (!tableColumns.length || new Set(tableColumns).size !== tableColumns.length ||
            tableColumns.some(column => typeof column !== "string")) invalid(table, "缺少或重复源列");
        if (counts[table] !== rows.length) invalid(table, "行数校验失败");
        if (!schema.some(entry => {
            const row = object(entry, "export.schema");
            return row.name === table && row.type === "table" && typeof row.sql === "string";
        })) invalid(table, "缺少源表定义");
        rows.forEach((item, i) => {
            const path = `${table}[${i}]`;
            const row = object(item, path);
            if (tableColumns.length !== Object.keys(row).length || tableColumns.some(c => !Object.hasOwn(row, c as string))) {
                invalid(path, "未包含完整源列");
            }
            const shape = table === "works" ? workShape : table === "logs" ? logShape : {};
            const selected: Record<string, unknown> = Object.fromEntries(Object.keys(shape)
                .filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
            fields(selected, shape, path);
        });
    }
    const data = input as unknown as LegacyExport;
    for (const rows of [data.works, data.logs]) {
        if (new Set(rows.map(row => row.id)).size !== rows.length) invalid("export", "重复源 ID");
    }
    return data;
}

const dictionary = (validator: typeof string) => (value: unknown, path: string) => {
    for (const [key, item] of Object.entries(object(value, path))) {
        nonempty(key, path);
        validator(item, `${path}.${key}`);
    }
};
const names = (v: unknown, p: string) => {
    const list = array(v, p);
    list.forEach((item, i) => nonempty(item, `${p}[${i}]`));
    if (new Set(list).size !== list.length) invalid(p, "重复值");
};
export function parseRules(input: unknown): Rules {
    fields(input, {
        units: dictionary(nonempty),
        uncertainUnits: names,
        dates: dictionary((v, p) => { fields(v, { at: nullable(iso), reason: nonempty }, p); }),
        compatibleTotals: dictionary((v, p) => { array(v, p).forEach(item => positive(item, p)); }),
        homeWorkIds: names,
        keepIncompleteRound: dictionary(positive),
        splitBefore: dictionary(nonempty),
        ignoreProgress: dictionary(nonempty),
        confirmations: (v, p) => {
            array(v, p).forEach((item, i) => fields(item, {
                workId: nonempty, round: positive, progress: numeric, confirmedAt: iso, reason: nonempty,
            }, `${p}[${i}]`));
        },
    }, "rules", true);
    return input as Rules;
}
