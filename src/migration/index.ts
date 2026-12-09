import { createHash } from "node:crypto";
import type { Snapshot } from "../backup/model.ts";
import { compareId, compareProgress } from "../domain/timeline.ts";
import type { Experience, ProgressRecord, Work } from "../domain/model.ts";
import { evidence, type Evidence } from "./agents/dates.ts";
import { parseExport, parseRules, types, type LegacyLog, type LegacyWork, type Rules } from "./agents/input.ts";

type Issue = { severity: "review" | "blocking"; code: string; workId?: string; round?: number; logId?: string; detail?: unknown };
type Trace = { id: string; workId: string; seq: number; round: number; targetRound?: number; decisions: string[]; experienceId?: string; progressId?: string };
type Confirmation = NonNullable<Rules["confirmations"]>[number];
type Draft = { rounds: number[]; experiences: Experience[]; records: ProgressRecord[]; expectedLatest: { round:number; experienceId:string; expected:number|null; actual:number|null }[] };
export const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const stableId = (workId: string, round: number) => digest(JSON.stringify([workId, round]));
const isDone = (log: LegacyLog) => log.status === "done" && log.event !== "progress";
const bySeq = (a: LegacyLog, b: LegacyLog) => a.seq - b.seq || compareId(a.id, b.id);
const hasOwn = <T>(mapping: Record<string, T> | undefined, key: string): T | undefined =>
    mapping && Object.hasOwn(mapping, key) ? mapping[key] : undefined;

export function migrateHistorical(raw: unknown, externalRules: unknown = {}) {
    const source = parseExport(raw);
    const rules = parseRules(externalRules);
    const issues: Issue[] = [];
    const add = (code: string, issue: Omit<Issue,"code"|"severity"> = {}, severity: Issue["severity"] = "review") =>
        issues.push({ code, severity, ...issue });
    const snapshot: Snapshot = {
        formatVersion: 1, workTypes: Object.values(types), works: [], experiences: [], progressRecords: [],
        home: { workIds: [] }, collections: [],
    };
    const allLogs = [...source.logs].sort((a, b) => compareId(a.work_id, b.work_id) || bySeq(a, b));
    const byWork = Map.groupBy(allLogs, log => log.work_id);
    const trace = new Map<string, Trace>(allLogs.map(log => [log.id, {
        id:log.id, workId:log.work_id, seq:log.seq, round:log.round, decisions:[],
    }]));
    const works = [...source.works].sort((a, b) => compareId(a.id, b.id));
    const workIds = new Set(works.map(w => w.id));
    const sourceLogIds = new Set(allLogs.map(l => l.id));
    const confirmed = new Map<string, Confirmation>();
    for (const rule of rules.confirmations ?? []) {
        const key = stableId(rule.workId, rule.round);
        if (confirmed.has(key)) throw new Error("重复人工确认规则");
        confirmed.set(key, rule);
    }
    for (const group of [rules.units, rules.compatibleTotals, rules.keepIncompleteRound]) {
        for (const id of Object.keys(group ?? {})) if (!workIds.has(id)) add("unmatched-work-rule", {workId:id}, "blocking");
    }
    for (const id of rules.uncertainUnits ?? []) if (!workIds.has(id)) add("unmatched-unit-review", {workId:id}, "blocking");
    for (const id of Object.keys(rules.dates ?? {})) if (!sourceLogIds.has(id)) add("unmatched-date-rule", {logId:id}, "blocking");
    const splitByWork = new Map<string, LegacyLog[]>();
    const ignoredProgress = new Set<string>();
    for (const [logId, reason] of Object.entries(rules.splitBefore ?? {})) {
        const log = allLogs.find(item => item.id === logId);
        if (!log || !workIds.has(log.work_id)) {
            add("unmatched-split-rule", {logId,detail:reason}, "blocking");
            continue;
        }
        const entries = splitByWork.get(log.work_id) ?? [];
        entries.push(log);
        splitByWork.set(log.work_id, entries);
    }
    for (const [logId, reason] of Object.entries(rules.ignoreProgress ?? {})) {
        if (!sourceLogIds.has(logId)) add("unmatched-ignore-progress-rule", {logId,detail:reason}, "blocking");
    }
    for (const log of allLogs) if (!workIds.has(log.work_id)) {
        trace.get(log.id)!.decisions.push("孤儿日志，仅保留源档");
        add("orphan-log", {workId:log.work_id,logId:log.id}, "blocking");
    }

    const drafts: { workId: string; draft: Draft }[] = [];
    for (const original of works) {
        const history = splitHistory(byWork.get(original.id) ?? [], original.id);
        const workId = original.id;
        const mark = (code: string, detail?: unknown, severity: Issue["severity"] = "review") => add(code, {workId,detail},severity);
        if (original.long_review_url.trim()) mark("long-review-retained-in-source", original.long_review_url);
        const type = hasOwn(types, original.type);
        if (original.deleted_at !== null || !type || original.total_progress < 1) {
            mark("work-retained-in-source", {deleted: original.deleted_at !== null, type: original.type, total: original.total_progress}, "blocking");
            for (const log of history) trace.get(log.id)!.decisions.push("作品待核查，日志仅保留源档");
            continue;
        }
        const unit = hasOwn(rules.units, workId) ?? (original.type === "Anime" ? "集" : "章");
        if (rules.uncertainUnits?.includes(workId) && !hasOwn(rules.units, workId)) mark("unit-awaits-confirmation", unit);
        if (original.total_progress > 1 && unit === "%" && original.total_progress !== 100) {
            mark("invalid-percentage-scale", {unit,total:original.total_progress}, "blocking");
        }
        const scale = original.total_progress === 1 || (unit === "%" && original.total_progress !== 100)
            ? null : {unit,total:original.total_progress};
        const work: Work = { id: workId, title:original.title, creator:original.creator.trim() ? original.creator : null,
            releaseYear:original.release_year, typeId:type.id, progressScale:scale };
        snapshot.works.push(work);
        const draft = migrateWork(original, work, history);
        drafts.push({ workId, draft });
        snapshot.experiences.push(...draft.experiences);
        snapshot.progressRecords.push(...draft.records);
    }
    const included = new Set(snapshot.works.map(w => w.id));
    const reading = works.filter(w => included.has(w.id) && byWork.get(w.id)?.at(-1)?.status === "reading").map(w => w.id);
    const configuredHome = rules.homeWorkIds;
    if (configuredHome && (configuredHome.length !== reading.length || configuredHome.some(id => !reading.includes(id)))) {
        add("home-rule-does-not-match-reading", {detail:{configured:configuredHome,reading}}, "blocking");
        snapshot.home.workIds = reading;
    } else {
        snapshot.home.workIds = configuredHome ?? reading;
    }
    if (reading.length !== 2) add("reading-count-changed", {detail:{reading}});
    for (const rule of confirmed.values()) add("unused-confirmation", {workId:rule.workId,round:rule.round,detail:rule.reason}, "blocking");
    for (const logId of Object.keys(rules.ignoreProgress ?? {})) if (sourceLogIds.has(logId) && !ignoredProgress.has(logId)) {
        add("unused-ignore-progress-rule", {logId}, "blocking");
    }

    return { snapshot, issues, trace: [...trace.values()], mappings: drafts.map(({workId,draft}) => ({
        workId, rounds:draft.rounds, experienceIds:draft.experiences.map(e => e.id), currentProgress:draft.expectedLatest,
    })), comparisons: {
        sourceWorks: source.works.length, sourceLogs:source.logs.length, sourceImportBatches:source.import_batches.length,
        works:snapshot.works.length, experiences:snapshot.experiences.length, completed:snapshot.experiences.filter(e=>e.completed).length,
        progressRecords:snapshot.progressRecords.length, visibleWorks:new Set(snapshot.experiences.map(e=>e.workId)).size,
        home:snapshot.home.workIds,
    } };

    // 仅在明确人工指定的末轮切分一次；原始 round 不改写，映射保留目标轮次。
    function splitHistory(history: LegacyLog[], workId: string): LegacyLog[] {
        const splits = splitByWork.get(workId);
        if (!splits?.length) return history;
        const cut = splits[0];
        const maxRound = Math.max(...history.map(log => log.round));
        const before = history.filter(log => log.seq < cut.seq && log.round === cut.round);
        if (splits.length !== 1 || cut.round !== maxRound || cut.status !== "reading" ||
            !before.some(isDone) || !Number.isSafeInteger(maxRound + 1)) {
            add("invalid-split-rule", {workId,logId:cut.id}, "blocking");
            return history;
        }
        const reason = hasOwn(rules.splitBefore, cut.id)!;
        return history.map(log => {
            if (log.round !== cut.round || log.seq < cut.seq) return log;
            const item = trace.get(log.id)!;
            item.targetRound = maxRound + 1;
            item.decisions.push("人工确认拆分经历：" + reason);
            return {...log,round:maxRound + 1};
        });
    }

    function migrateWork(original: LegacyWork, work: Work, logs: LegacyLog[]): Draft {
        const scope = {workId:work.id};
        const lastCompletion = logs.findLast(isDone);
        const rounds = Map.groupBy(logs, log => log.round);
        const overlaps = [...rounds].filter(([, entries]) => entries.some(l => l.status !== "wish") && !entries.some(isDone)).map(([round]) => round);
        const chosen = hasOwn(rules.keepIncompleteRound, work.id);
        if (overlaps.length > 1) add("overlapping-incomplete-rounds", {...scope,detail:{rounds:overlaps,chosen}}, chosen && overlaps.includes(chosen) ? "review" : "blocking");
        if (chosen !== undefined && !overlaps.includes(chosen)) add("unmatched-incomplete-round-rule", {...scope,round:chosen}, "blocking");
        if (logs.some((l, i) => i > 0 && (l.seq === logs[i-1].seq || l.round < logs[i-1].round))) {
            add("non-monotonic-round-or-duplicate-seq", scope, "blocking");
        }
        const result: Draft = { rounds:[...rounds.keys()], experiences:[], records:[], expectedLatest:[] };
        for (const [round, entries] of rounds) {
            const roundScope = {...scope,round};
            const first = entries.find(l => l.status !== "wish");
            const completions = entries.filter(isDone);
            // One legacy round becomes one experience. Earlier completion flags can be
            // followed by real progress in that same round; use its final explicit completion.
            const done = completions.at(-1);
            if (done) {
                const reopened = entries.filter(l => l.seq > completions[0].seq && l.status === "reading");
                if (reopened.length) add("reading-after-completion-in-same-round", {...roundScope,detail:reopened.map(l => l.id)});
            }
            const id = "legacy-" + stableId(work.id, round);
            const decision = (log: LegacyLog, value: string) => trace.get(log.id)!.decisions.push(value);
            if (completions.length > 1) add("repeated-completion", {...roundScope,detail:completions.map(l => l.id)});
            if (overlaps.length > 1 && !done && chosen !== round) {
                for (const log of entries) decision(log, "未完成轮次重叠，待核查，仅保留源档");
                continue;
            }
            if (first) result.experiences.push({
                id, workId:work.id, completed:!!done, startedAt:null, completedAt:null,
            });
            let previous = 0;
            const records: { record: ProgressRecord; date: Evidence }[] = [];
            const dates = new Map(entries.map(log => {
                const override = hasOwn(rules.dates, log.id);
                const data = evidence(log, source.exportedAt, override);
                if (!data.at && !log.inferred && !override) add("unreliable-date", {...roundScope,logId:log.id,detail:data.reason});
                if (override) decision(log, "采用外部日期证据：" + override.reason);
                return [log.id, data] as const;
            }));
            for (const log of entries) {
                if (log.status === "wish") {
                    decision(log,"想读状态，仅保留源档");
                    if (log.progress !== 0) add("wish-with-progress", {...roundScope,logId:log.id,detail:log.progress});
                    continue;
                }
                const entry = trace.get(log.id)!;
                entry.experienceId = id;
                if (log === first) decision(log, "建立经历");
                if (log === done) decision(log, "保留本轮最后一次明确完成事实");
                else if (isDone(log)) decision(log, "同轮较早完成标记保留在源档，仍保留有效进度");
                if (log.status === "done" && !isDone(log)) add("done-on-progress-only", {...roundScope,logId:log.id});
                const ignored = hasOwn(rules.ignoreProgress, log.id);
                if (ignored !== undefined) {
                    ignoredProgress.add(log.id);
                    decision(log, "人工确认非实际进度，仅保留源档：" + ignored);
                    continue;
                }
                if (!work.progressScale || log.total_snapshot === 1) {
                    decision(log, "未设置计量或旧二元位置，仅保留源档");
                    continue;
                }
                if (log.progress === 0 && log.total_snapshot !== work.progressScale.total) {
                    decision(log, "总量变化前的零值按当前单位解释");
                }
                if (log.progress < 0 || log.progress > work.progressScale.total! || log.progress > log.total_snapshot ||
                    log.total_snapshot < 1 || (log.progress !== 0 && log.total_snapshot !== work.progressScale.total &&
                    !hasOwn(rules.compatibleTotals, work.id)?.includes(log.total_snapshot))) {
                    decision(log, "进度范围或历史单位待核查，仅保留源档");
                    add("incompatible-progress-scale", {...roundScope,logId:log.id,detail:{
                        progress:log.progress,oldTotal:log.total_snapshot,newScale:work.progressScale,
                    }}, "blocking");
                    continue;
                }
                if (log.progress === previous) {
                    decision(log, "初始零值或重复位置，不另存快照");
                    continue;
                }
                previous = log.progress;
                const date = dates.get(log.id)!;
                const record = {id:log.id,experienceId:id,occurredAt:date.at,progress:log.progress};
                if (log === done && original.date_precision === "unknown" && round === lastCompletion?.round &&
                    hasOwn(rules.dates, log.id) === undefined) record.occurredAt = null;
                records.push({record,date:{...date,at:record.occurredAt,rank:record.occurredAt ? date.rank : 0}});
                entry.progressId = log.id;
                decision(log, "保留真实进度变化：" + (record.occurredAt ? date.reason : "历史日期未知"));
            }
            if (!first) continue;
            const experience = result.experiences.at(-1)!;
            const missing: Evidence = { at:null,rank:0,reason:"无可信证据" };
            const start = first.status === "reading" && first.progress === 0 ? dates.get(first.id)! : missing;
            let finish = done ? dates.get(done.id)! : missing;
            if (done && original.date_precision === "unknown" && round === lastCompletion?.round &&
                hasOwn(rules.dates, done.id) === undefined) {
                finish = missing;
                decision(done, "作品级未知完成日期适用于最后完成轮次");
            }
            for (const [field, proof] of [["startedAt",start],["completedAt",finish]] as const) {
                experience[field] = proof.at;
            }
            if (start.at && finish.at && start.at > finish.at) {
                if (start.rank <= finish.rank) experience.startedAt = null;
                if (start.rank >= finish.rank) experience.completedAt = null;
                add("start-after-completion", {...roundScope,detail:{start,finish}}, "blocking");
            }
            for (const { record, date } of records) {
                const beforeStart = record.occurredAt && experience.startedAt && record.occurredAt < experience.startedAt;
                const afterFinish = record.occurredAt && experience.completedAt && record.occurredAt > experience.completedAt;
                if (beforeStart || afterFinish) {
                    const low = beforeStart ? start : finish;
                    if (low.rank < date.rank) {
                        if (beforeStart) experience.startedAt = null;
                        else experience.completedAt = null;
                    } else {
                        record.occurredAt = null;
                        decision(entries.find(l => l.id === record.id)!, "日期与经历时间边界冲突，候选留空");
                    }
                    add("progress-outside-experience-dates", {...roundScope,logId:record.id,detail:{date,start,finish}});
                }
            }
            const expected = records.at(-1)?.record.progress ?? null;
            const latest = () => records.map(item => item.record).sort(compareProgress)[0]?.progress ?? null;
            const confirmation = confirmed.get(stableId(work.id, round));
            if (confirmation) {
                confirmed.delete(stableId(work.id, round));
                const confirmationId = "legacy-confirmation-" + stableId(work.id, round);
                if (experience.completed || !work.progressScale || confirmation.progress < 0 ||
                    confirmation.progress > work.progressScale.total! || sourceLogIds.has(confirmationId) ||
                    (experience.startedAt && confirmation.confirmedAt < experience.startedAt) ||
                    records.some(item => item.record.occurredAt && item.record.occurredAt >= confirmation.confirmedAt)) {
                    add("invalid-confirmation-for-round", {...roundScope,detail:confirmation}, "blocking");
                } else if (latest() !== confirmation.progress) {
                    const record = {id:confirmationId,experienceId:id,occurredAt:confirmation.confirmedAt,progress:confirmation.progress};
                    records.push({record,date:{at:confirmation.confirmedAt,rank:3,reason:confirmation.reason}});
                    add("new-human-progress-confirmation", {...roundScope,detail:confirmation});
                } else add("confirmed-value-already-current", {...roundScope,detail:confirmation});
            }
            const actual = latest();
            const verified = confirmation?.progress ?? expected;
            result.expectedLatest.push({round,experienceId:id,expected:verified,actual});
            if (actual !== verified) {
                // Completed experiences do not expose an active progress value. Keep the
                // terminal position even when its historical date is unknown; do not invent
                // a date merely to make it sort last. Unfinished progress must still match.
                const completedUnknownTerminal = experience.completed && !confirmation &&
                    records.at(-1)?.record.occurredAt === null;
                add("latest-progress-disagrees-with-seq", {...roundScope,detail:{
                    expected:verified,actual,completed:experience.completed,records:records.map(item=>item.record),
                }}, completedUnknownTerminal ? "review" : "blocking");
            }
            result.records.push(...records.map(item => item.record));
        }
        return result;
    }
}
