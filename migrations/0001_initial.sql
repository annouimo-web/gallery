-- 六张业务表；时间采用 UTC ISO 8601，未知日期保留 NULL。
CREATE TABLE work_types (
    id   TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE works (
    id             TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    title          TEXT NOT NULL CHECK (length(trim(title)) > 0),
    type_id        TEXT NOT NULL REFERENCES work_types(id),
    creator        TEXT,
    release_year   INTEGER,
    progress_unit  TEXT,
    progress_total REAL,
    CHECK (progress_unit IS NULL OR length(trim(progress_unit)) > 0),
    CHECK (progress_total IS NULL OR (progress_unit IS NOT NULL AND progress_total > 0 AND progress_total <= 1.7976931348623157e308)),
    CHECK (progress_unit IS NOT '%' OR (progress_total IS NOT NULL AND progress_total = 100))
) STRICT;
CREATE INDEX works_type ON works(type_id);

CREATE TABLE experiences (
    id           TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    work_id      TEXT NOT NULL REFERENCES works(id),
    started_at   TEXT,
    completed    INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    completed_at TEXT,
    -- 完成事实与日期独立；已完成但日期未知是合法历史数据。
    CHECK (completed = 1 OR completed_at IS NULL),
    CHECK (started_at IS NULL OR completed_at IS NULL OR started_at <= completed_at)
) STRICT;
CREATE INDEX experiences_work ON experiences(work_id, started_at DESC, id);
CREATE UNIQUE INDEX experiences_one_active ON experiences(work_id) WHERE completed = 0;

CREATE TABLE progress_records (
    id            TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    experience_id TEXT NOT NULL REFERENCES experiences(id),
    occurred_at   TEXT,
    progress      REAL NOT NULL CHECK (progress >= 0 AND progress <= 1.7976931348623157e308)
) STRICT;
CREATE INDEX progress_records_experience ON progress_records(experience_id, occurred_at DESC, id);

-- 首页只有一份有序作品引用；不属于作品元数据。
CREATE TABLE home_items (
    work_id  TEXT PRIMARY KEY NOT NULL REFERENCES works(id),
    position INTEGER NOT NULL UNIQUE CHECK (position >= 0)
) STRICT;

-- Markdown 正文是清单结构与作品引用的唯一来源。
CREATE TABLE collections (
    id       TEXT PRIMARY KEY NOT NULL CHECK (length(trim(id)) > 0),
    name     TEXT NOT NULL CHECK (length(trim(name)) > 0),
    content  TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
) STRICT;
