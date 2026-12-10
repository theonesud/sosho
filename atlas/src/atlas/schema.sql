CREATE TABLE api_edges (
    side TEXT,
    method TEXT,
    path TEXT,
    path_norm TEXT,
    file TEXT,
    line INTEGER
);

CREATE TABLE env_vars (
    name TEXT,
    role TEXT,
    file TEXT,
    line INTEGER
);

CREATE TABLE infra_wiring (
    kind TEXT,
    service TEXT,
    key TEXT,
    value TEXT,
    file TEXT,
    line INTEGER
);

CREATE TABLE diagnostics (
    tool TEXT,
    code TEXT,
    category TEXT,
    message TEXT,
    file TEXT,
    line INTEGER,
    top_dir TEXT
);

CREATE VIEW v_env_drift AS
SELECT 'missing_in_infra' AS issue, r.name, r.file, r.line
FROM env_vars r
WHERE r.role LIKE 'read_%'
  AND NOT EXISTS (
      SELECT 1 FROM env_vars d WHERE d.name = r.name AND d.role LIKE 'defined_%'
  )
UNION ALL
SELECT 'dead_in_infra', d.name, d.file, d.line
FROM env_vars d
WHERE d.role LIKE 'defined_%'
  AND NOT EXISTS (
      SELECT 1 FROM env_vars r WHERE r.name = d.name AND r.role LIKE 'read_%'
  )
UNION ALL
SELECT 'public_secret', e.name, e.file, e.line
FROM env_vars e
WHERE (e.name LIKE 'NEXT\_PUBLIC\_%' ESCAPE '\' OR e.name LIKE 'VITE\_%' ESCAPE '\')
  AND regexp_matches(e.name, 'KEY|SECRET|TOKEN|PASSWORD');

CREATE VIEW v_api_drift AS
SELECT 'orphan_endpoint' AS issue, b.method, b.path_norm, b.file, b.line
FROM api_edges b
WHERE b.side = 'backend'
  AND NOT EXISTS (
      SELECT 1 FROM api_edges f
      WHERE f.side = 'frontend'
        AND f.path_norm = b.path_norm
        AND (f.method IS NULL OR f.method = b.method)
  )
UNION ALL
SELECT 'broken_call', f.method, f.path_norm, f.file, f.line
FROM api_edges f
WHERE f.side = 'frontend'
  AND NOT EXISTS (
      SELECT 1 FROM api_edges b
      WHERE b.side = 'backend'
        AND b.path_norm = f.path_norm
        AND (f.method IS NULL OR f.method = b.method)
  );

CREATE VIEW v_tightening_summary AS
SELECT tool, category, top_dir, count(*) AS n
FROM diagnostics
GROUP BY tool, category, top_dir
ORDER BY n DESC, tool, category, top_dir;
