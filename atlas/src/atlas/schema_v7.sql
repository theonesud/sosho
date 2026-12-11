CREATE TABLE test_coverage (
    lang TEXT,
    test_id TEXT,
    file TEXT,
    hit_count INTEGER
);

CREATE TABLE git_cochange (
    file_a TEXT,
    file_b TEXT,
    shared_commits INTEGER,
    coupling_score DOUBLE
);

CREATE TABLE file_churn (
    file TEXT,
    commits INTEGER
);

CREATE TABLE intent_notes (
    id TEXT,
    target TEXT,
    target_hash TEXT,
    current_hash TEXT,
    summary TEXT,
    constraints TEXT,
    source_ref TEXT
);

CREATE VIEW v_hidden_coupling AS
SELECT g.file_a, g.file_b, g.shared_commits, g.coupling_score
FROM git_cochange g
WHERE g.coupling_score >= 0.4
  AND NOT EXISTS (
      SELECT 1 FROM module_edges e
      WHERE NOT e.external
        AND ((e.src = g.file_a AND e.dst = g.file_b) OR (e.src = g.file_b AND e.dst = g.file_a))
  )
  AND NOT EXISTS (
      SELECT 1 FROM api_edges a1
      JOIN api_edges a2 ON a1.path_norm = a2.path_norm
      WHERE a1.file = g.file_a AND a2.file = g.file_b
  );

CREATE VIEW v_untested_hotspots AS
WITH
diag AS (SELECT file, count(*) AS n FROM diagnostics GROUP BY file),
cov AS (SELECT file, sum(hit_count) AS hits FROM test_coverage GROUP BY file)
SELECT
    m.path,
    m.unit,
    coalesce(ch.commits, 0) AS commits,
    m.fan_in,
    m.fan_out,
    coalesce(d.n, 0) AS violations,
    coalesce(c.hits, 0) AS cov_hits,
    (coalesce(ch.commits, 0) + 1)
    * (m.fan_in + m.fan_out + 1)
    * (coalesce(d.n, 0) + 1)::DOUBLE
    / (coalesce(c.hits, 0) + 1) AS score
FROM v_module_metrics m
LEFT JOIN file_churn ch ON ch.file = m.path
LEFT JOIN diag d ON d.file = m.path
LEFT JOIN cov c ON c.file = m.path
WHERE NOT regexp_matches(m.unit, '(:tests|/tests)$');

CREATE VIEW v_stale_intent AS
SELECT id, target, target_hash, current_hash, source_ref
FROM intent_notes
WHERE current_hash = '' OR (target_hash <> '' AND target_hash <> current_hash);
