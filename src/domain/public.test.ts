import { test } from "node:test";
import assert from "node:assert/strict";
import type { Work, Experience } from "./model.ts";
import { selectPublicWorks } from "./public.ts";

const work = (id: string): Work => ({ id, title: id, typeId: "book", creator: null, releaseYear: null });
const experience = (workId: string, startedAt: string | null, completedAt: string | null = null): Experience =>
    ({ id: workId + String(startedAt), workId, startedAt, completedAt, progressScale: null });

test("按最近开始时间排列，重读仍只出现一次，完成时间不影响顺序", () => {
    const works = ["old", "new", "reread", "private"].map(work);
    const experiences = [
        experience("old", "2024-01-01T12:00:00Z", "2026-12-08T12:00:00Z"),
        experience("new", "2026-12-01T12:00:00Z"),
        experience("reread", "2023-01-01T12:00:00Z"),
        experience("reread", "2026-12-09T12:00:00Z"),
    ];
    assert.deepEqual(selectPublicWorks(works, experiences).map(w => w.id), ["reread", "new", "old"]);
    assert.deepEqual(works.map(w => w.id), ["old", "new", "reread", "private"]);
});

test("未知开始日期置后，同一时间稳定排序；未知日期不覆盖已知日期", () => {
    const works = ["z", "b", "a", "unknown"].map(work);
    const experiences = [
        experience("z", "2025-01-01T00:00:00Z"),
        experience("b", "2026-01-01T08:00:00+08:00"),
        experience("a", "2026-01-01T00:00:00Z"),
        experience("a", null),
        experience("unknown", null, "2026-12-09T00:00:00Z"),
    ];
    assert.deepEqual(selectPublicWorks(works, experiences).map(w => w.id), ["a", "b", "z", "unknown"]);
});
