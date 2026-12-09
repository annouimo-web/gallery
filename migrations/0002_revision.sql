-- 每次业务行变更都推进修订号；并发校验失败时 CHECK 中止整批写入。
CREATE TABLE gallery_revision (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision INTEGER NOT NULL CHECK (revision >= 0 AND revision <= 9007199254740991)
) STRICT;
INSERT INTO gallery_revision VALUES (1, 0);

CREATE TRIGGER gallery_revision_work_types_insert
AFTER INSERT ON work_types BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_work_types_update
AFTER UPDATE ON work_types BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_work_types_delete
AFTER DELETE ON work_types BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_works_insert
AFTER INSERT ON works BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_works_update
AFTER UPDATE ON works BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_works_delete
AFTER DELETE ON works BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_experiences_insert
AFTER INSERT ON experiences BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_experiences_update
AFTER UPDATE ON experiences BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_experiences_delete
AFTER DELETE ON experiences BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_progress_records_insert
AFTER INSERT ON progress_records BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_progress_records_update
AFTER UPDATE ON progress_records BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_progress_records_delete
AFTER DELETE ON progress_records BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_home_items_insert
AFTER INSERT ON home_items BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_home_items_update
AFTER UPDATE ON home_items BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_home_items_delete
AFTER DELETE ON home_items BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_collections_insert
AFTER INSERT ON collections BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_collections_update
AFTER UPDATE ON collections BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;

CREATE TRIGGER gallery_revision_collections_delete
AFTER DELETE ON collections BEGIN
    UPDATE gallery_revision SET revision = revision + 1 WHERE singleton = 1;
END;
