CREATE TABLE duplicates (
    clone_id INTEGER,
    lang TEXT,
    file TEXT,
    start_line INTEGER,
    end_line INTEGER,
    tokens INTEGER,
    is_test BOOLEAN
);

CREATE TABLE functions (
    lang TEXT,
    file TEXT,
    name TEXT,
    line INTEGER,
    end_line INTEGER,
    loc INTEGER,
    params INTEGER,
    branches INTEGER,
    max_depth INTEGER,
    is_test BOOLEAN
);

CREATE TABLE limits (
    issue TEXT,
    value INTEGER
);

CREATE VIEW v_duplicates AS
SELECT
    a.clone_id,
    a.lang,
    a.tokens,
    a.end_line - a.start_line + 1 AS lines,
    a.file AS file_a,
    a.start_line AS start_a,
    a.end_line AS end_a,
    b.file AS file_b,
    b.start_line AS start_b,
    b.end_line AS end_b,
    a.is_test OR b.is_test AS is_test
FROM duplicates a
JOIN duplicates b
  ON a.clone_id = b.clone_id
 AND (a.file < b.file OR (a.file = b.file AND a.start_line < b.start_line));

CREATE VIEW v_complexity AS
SELECT l.issue, f.lang, f.file, f.line, f.name,
    CASE l.issue
        WHEN 'long_function' THEN f.loc
        WHEN 'complex_function' THEN f.branches
        WHEN 'deep_nesting' THEN f.max_depth
        ELSE f.params
    END AS value
FROM functions f
JOIN limits l ON NOT f.is_test AND l.issue <> 'large_file'
 AND CASE l.issue
        WHEN 'long_function' THEN f.loc
        WHEN 'complex_function' THEN f.branches
        WHEN 'deep_nesting' THEN f.max_depth
        ELSE f.params
    END > l.value
UNION ALL
SELECT 'large_file', m.lang, m.path, 1, m.path, m.loc
FROM modules m
JOIN limits l ON l.issue = 'large_file' AND m.loc > l.value
WHERE NOT regexp_matches(m.unit, '(:tests|/tests)$');

CREATE VIEW v_untested AS
WITH RECURSIVE
test_files AS (
    SELECT path FROM modules WHERE regexp_matches(unit, '(:tests|/tests)$')
),
reached(lang, symbol, depth) AS (
    SELECT DISTINCT r.lang, r.symbol, 1
    FROM symbol_refs r
    JOIN test_files t ON t.path = r.file
    WHERE r.role = 'ref'
    UNION
    SELECT r.lang, r.symbol, w.depth + 1
    FROM reached w
    JOIN symbol_refs r ON r.lang = w.lang AND r.caller = w.symbol
    WHERE r.role = 'ref' AND w.depth < 6
)
SELECT s.lang, s.kind, s.name, s.file, s.line
FROM symbols s
WHERE (
      s.kind IN ('function', 'method', 'class')
      OR (
          s.kind = 'property'
          AND EXISTS (
              SELECT 1 FROM functions f
              WHERE f.lang = s.lang AND f.file = s.file AND f.line = s.line
          )
      )
  )
  AND s.file NOT IN (SELECT path FROM test_files)
  AND NOT EXISTS (
      SELECT 1 FROM symbol_exclusions x WHERE x.lang = s.lang AND x.symbol = s.symbol
  )
  AND NOT EXISTS (
      SELECT 1 FROM reached w WHERE w.lang = s.lang AND w.symbol = s.symbol
  );

CREATE OR REPLACE VIEW v_dead_symbols AS
SELECT s.lang, s.kind, s.name, s.file, s.line, s.symbol
FROM symbols s
WHERE (
      s.kind IN ('function', 'method', 'class', 'interface', 'type', 'enum', 'variable')
      OR (
          s.kind = 'property'
          AND EXISTS (
              SELECT 1 FROM functions f
              WHERE f.lang = s.lang AND f.file = s.file AND f.line = s.line
          )
      )
  )
  AND NOT EXISTS (
      SELECT 1 FROM symbol_exclusions x WHERE x.lang = s.lang AND x.symbol = s.symbol
  )
  AND NOT EXISTS (
      SELECT 1 FROM symbol_refs r
      WHERE r.lang = s.lang
        AND r.symbol = s.symbol
        AND r.role IN ('ref', 'import')
        AND (r.file <> s.file OR r.line <> s.line)
        AND r.caller IS DISTINCT FROM s.symbol
  );

CREATE VIEW v_test_only AS
WITH
test_files AS (
    SELECT path FROM modules WHERE regexp_matches(unit, '(:tests|/tests)$')
),
used AS (
    SELECT s.lang, s.symbol, r.file IN (SELECT path FROM test_files) AS from_test
    FROM symbols s
    JOIN symbol_refs r ON r.lang = s.lang AND r.symbol = s.symbol
    WHERE r.role IN ('ref', 'import')
      AND (r.file <> s.file OR r.line <> s.line)
      AND r.caller IS DISTINCT FROM s.symbol
)
SELECT s.lang, s.kind, s.name, s.file, s.line
FROM symbols s
WHERE s.kind IN ('function', 'method', 'class', 'interface', 'type', 'enum', 'variable')
  AND s.file NOT IN (SELECT path FROM test_files)
  AND NOT EXISTS (
      SELECT 1 FROM symbol_exclusions x WHERE x.lang = s.lang AND x.symbol = s.symbol
  )
  AND EXISTS (SELECT 1 FROM used u WHERE u.lang = s.lang AND u.symbol = s.symbol AND u.from_test)
  AND NOT EXISTS (
      SELECT 1 FROM used u WHERE u.lang = s.lang AND u.symbol = s.symbol AND NOT u.from_test
  );
