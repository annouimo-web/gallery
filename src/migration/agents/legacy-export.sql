-- Read-only D1 snapshot. Keep the returned JSON object outside the Git worktree.
-- One SQL statement keeps schema, contents and counts on the same database snapshot.
SELECT json_object(
    'works', json((SELECT json_group_array(json_object(
            'id', id, 'title', title, 'creator', creator,
            'release_year', release_year, 'type', type, 'total_progress', total_progress,
            'short_review', short_review, 'long_review_url', long_review_url, 'added_at', added_at,
            'created_at', created_at, 'updated_at', updated_at, 'legacy_id', legacy_id,
            'deleted_at', deleted_at, 'sort_rank', sort_rank, 'date_precision', date_precision
        )) FROM works)),
    'logs', json((SELECT json_group_array(json_object(
            'id', id, 'work_id', work_id, 'seq', seq,
            'event', event, 'status', status, 'progress', progress,
            'total_snapshot', total_snapshot, 'round', round, 'logged_on', logged_on,
            'logged_at', logged_at, 'source', source, 'inferred', inferred,
            'created_at', created_at
        )) FROM logs)),
    'import_batches', json((SELECT json_group_array(json_object(
            'id', id, 'source', source, 'works_sha', works_sha,
            'logs_sha', logs_sha, 'works_count', works_count, 'logs_count', logs_count,
            'created_at', created_at
        )) FROM import_batches)),
    'schema', json((SELECT json_group_array(json_object('type', type, 'name', name, 'table', tbl_name, 'sql', sql)) FROM sqlite_schema)),
    'columns', json_object(
        'works', json((SELECT json_group_array(name) FROM pragma_table_info('works'))),
        'logs', json((SELECT json_group_array(name) FROM pragma_table_info('logs'))),
        'import_batches', json((SELECT json_group_array(name) FROM pragma_table_info('import_batches')))
    ),
    'counts', json_object(
        'works', (SELECT count(*) FROM works),
        'logs', (SELECT count(*) FROM logs),
        'import_batches', (SELECT count(*) FROM import_batches)
    ),
    'source', json_object('method', 'single D1 SELECT'),
    'exportedAt', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
) AS dump;
