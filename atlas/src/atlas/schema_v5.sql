CREATE TABLE api_schemas (
    side TEXT,
    model TEXT,
    field TEXT,
    type_kind TEXT,
    optional BOOLEAN,
    file TEXT,
    line INTEGER
);

CREATE TABLE api_contracts (
    method TEXT,
    path_norm TEXT,
    backend_model TEXT,
    frontend_schema TEXT,
    b_file TEXT,
    b_line INTEGER,
    f_file TEXT,
    f_line INTEGER,
    strict BOOLEAN
);

CREATE VIEW v_type_drift AS
WITH c AS (
    SELECT *, replace(backend_model, '[]', '') AS bm, replace(frontend_schema, '[]', '') AS fm
    FROM api_contracts
    WHERE backend_model IS NOT NULL AND frontend_schema IS NOT NULL
),
b AS (SELECT * FROM api_schemas WHERE side = 'backend'),
f AS (SELECT * FROM api_schemas WHERE side = 'frontend')
SELECT 'kind_mismatch' AS issue, method, path_norm, '[]' AS field,
    CASE WHEN backend_model LIKE '%[]' THEN 'backend list, frontend object'
         ELSE 'backend object, frontend list' END AS detail,
    b_file, b_line, f_file, f_line
FROM c WHERE (backend_model LIKE '%[]') <> (frontend_schema LIKE '%[]')
UNION ALL
SELECT CASE WHEN c.strict THEN 'missing_in_frontend' ELSE 'ignored_by_frontend' END,
    c.method, c.path_norm, b.field,
    c.bm || '.' || b.field || ' absent in ' || c.fm, b.file, b.line, c.f_file, c.f_line
FROM c JOIN b ON b.model = c.bm
WHERE EXISTS (SELECT 1 FROM f WHERE f.model = c.fm)
  AND NOT EXISTS (SELECT 1 FROM f WHERE f.model = c.fm AND f.field = b.field)
UNION ALL
SELECT 'unknown_in_backend', c.method, c.path_norm, f.field,
    c.fm || '.' || f.field || ' absent in ' || c.bm, c.b_file, c.b_line, f.file, f.line
FROM c JOIN f ON f.model = c.fm
WHERE EXISTS (SELECT 1 FROM b WHERE b.model = c.bm)
  AND NOT EXISTS (SELECT 1 FROM b WHERE b.model = c.bm AND b.field = f.field)
UNION ALL
SELECT 'optional_mismatch', c.method, c.path_norm, b.field,
    CASE WHEN b.optional
         THEN c.bm || '.' || b.field || ' optional in backend, required in ' || c.fm
         ELSE c.bm || '.' || b.field || ' required in backend, optional in ' || c.fm
    END,
    b.file, b.line, f.file, f.line
FROM c JOIN b ON b.model = c.bm JOIN f ON f.model = c.fm AND f.field = b.field
WHERE b.optional <> f.optional
UNION ALL
SELECT 'kind_mismatch', c.method, c.path_norm, b.field,
    c.bm || '.' || b.field || ' is ' || b.type_kind || ', ' || c.fm || ' has ' || f.type_kind,
    b.file, b.line, f.file, f.line
FROM c JOIN b ON b.model = c.bm JOIN f ON f.model = c.fm AND f.field = b.field
WHERE b.type_kind <> f.type_kind AND b.type_kind <> 'unknown' AND f.type_kind <> 'unknown';
