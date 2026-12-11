CREATE TABLE IF NOT EXISTS symbols_prev (
    lang TEXT,
    symbol TEXT,
    kind TEXT,
    name TEXT,
    file TEXT,
    line INTEGER,
    end_line INTEGER
);

CREATE OR REPLACE VIEW v_symbol_diff AS
WITH
prev_code AS (
    SELECT * FROM symbols_prev
    WHERE kind IN ('function', 'method', 'class', 'interface', 'type', 'enum', 'variable')
),
curr_code AS (
    SELECT * FROM symbols
    WHERE kind IN ('function', 'method', 'class', 'interface', 'type', 'enum', 'variable')
),
gone AS (
    SELECT p.* FROM prev_code p
    WHERE NOT EXISTS (
        SELECT 1 FROM curr_code c WHERE c.lang = p.lang AND c.symbol = p.symbol
    )
),
born AS (
    SELECT c.* FROM curr_code c
    WHERE NOT EXISTS (
        SELECT 1 FROM prev_code p WHERE p.lang = c.lang AND p.symbol = c.symbol
    )
),
moved AS (
    SELECT
        p.lang, p.kind, p.name, p.symbol AS old_sym, c.symbol AS new_sym,
        p.file AS old_file, p.line AS old_line, c.file AS new_file, c.line AS new_line
    FROM gone p
    JOIN born c
      ON c.lang = p.lang AND c.kind = p.kind AND c.name = p.name AND c.file <> p.file
),
renamed AS (
    SELECT
        p.lang, p.kind, p.name || ' -> ' || c.name AS name,
        p.symbol AS old_sym, c.symbol AS new_sym,
        p.file AS old_file, p.line AS old_line, c.file AS new_file, c.line AS new_line
    FROM gone p
    JOIN born c
      ON c.lang = p.lang AND c.file = p.file AND c.kind = p.kind
     AND c.line = p.line AND c.name <> p.name
)
SELECT 'moved' AS change, lang, kind, name, old_file, old_line, new_file, new_line FROM moved
UNION ALL
SELECT 'renamed', lang, kind, name, old_file, old_line, new_file, new_line FROM renamed
UNION ALL
SELECT 'removed', g.lang, g.kind, g.name, g.file, g.line, NULL, NULL
FROM gone g
WHERE NOT EXISTS (SELECT 1 FROM moved m WHERE m.lang = g.lang AND m.old_sym = g.symbol)
  AND NOT EXISTS (SELECT 1 FROM renamed r WHERE r.lang = g.lang AND r.old_sym = g.symbol)
UNION ALL
SELECT 'added', b.lang, b.kind, b.name, NULL, NULL, b.file, b.line
FROM born b
WHERE NOT EXISTS (SELECT 1 FROM moved m WHERE m.lang = b.lang AND m.new_sym = b.symbol)
  AND NOT EXISTS (SELECT 1 FROM renamed r WHERE r.lang = b.lang AND r.new_sym = b.symbol);
