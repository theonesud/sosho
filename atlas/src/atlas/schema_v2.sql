CREATE TABLE modules (
    lang TEXT,
    path TEXT,
    unit TEXT,
    loc INTEGER
);

CREATE TABLE module_edges (
    lang TEXT,
    src TEXT,
    dst TEXT,
    external BOOLEAN,
    line INTEGER
);

CREATE VIEW v_cycles AS
WITH RECURSIVE
edges AS (
    SELECT DISTINCT src, dst FROM module_edges WHERE NOT external AND src <> dst
),
walk(start, node, path, depth) AS (
    SELECT src, dst, [src, dst], 1 FROM edges WHERE dst > src
    UNION ALL
    SELECT w.start, e.dst, list_append(w.path, e.dst), w.depth + 1
    FROM walk w
    JOIN edges e ON e.src = w.node
    WHERE w.depth < 8
      AND w.node <> w.start
      AND e.dst >= w.start
      AND (e.dst = w.start OR NOT list_contains(w.path, e.dst))
)
SELECT array_to_string(path, ' -> ') AS cycle, depth AS length
FROM walk
WHERE node = start;

CREATE VIEW v_module_metrics AS
WITH edges AS (
    SELECT DISTINCT src, dst FROM module_edges WHERE NOT external AND src <> dst
),
fan_out AS (SELECT src AS path, count(*) AS n FROM edges GROUP BY src),
fan_in AS (SELECT dst AS path, count(*) AS n FROM edges GROUP BY dst),
base AS (
    SELECT m.path, m.unit, coalesce(i.n, 0) AS fan_in, coalesce(o.n, 0) AS fan_out, m.loc
    FROM modules m
    LEFT JOIN fan_in i ON i.path = m.path
    LEFT JOIN fan_out o ON o.path = m.path
),
cut AS (
    SELECT quantile_cont(fan_in, 0.9) AS p_in, quantile_cont(fan_out, 0.9) AS p_out FROM base
)
SELECT
    b.path,
    b.unit,
    b.fan_in,
    b.fan_out,
    b.fan_out::DOUBLE / NULLIF(b.fan_in + b.fan_out, 0) AS instability,
    b.loc,
    (b.fan_in >= c.p_in AND b.fan_out >= c.p_out AND b.fan_in >= 5 AND b.fan_out >= 5) AS god
FROM base b
CROSS JOIN cut c;

CREATE VIEW v_arch_violations AS
WITH RECURSIVE
me AS (
    SELECT e.src, e.dst, min(e.line) AS line, s.unit AS su, d.unit AS du
    FROM module_edges e
    JOIN modules s ON s.path = e.src
    JOIN modules d ON d.path = e.dst
    WHERE NOT e.external
    GROUP BY e.src, e.dst, s.unit, d.unit
),
ue AS (SELECT su, du, count(*) AS n FROM me WHERE su <> du GROUP BY su, du),
flow AS (
    SELECT 'against_flow' AS rule, ab.su, ab.du, ab.n AS n_ab, ba.n AS n_ba
    FROM ue ab JOIN ue ba ON ab.su = ba.du AND ab.du = ba.su
    WHERE ab.n < ba.n
    UNION ALL
    SELECT 'mutual', ab.su, ab.du, ab.n, ba.n
    FROM ue ab JOIN ue ba ON ab.su = ba.du AND ab.du = ba.su
    WHERE ab.n = ba.n
),
walk(start, node, path, depth) AS (
    SELECT su, du, [su, du], 1 FROM ue WHERE du > su
    UNION ALL
    SELECT w.start, ue.du, list_append(w.path, ue.du), w.depth + 1
    FROM walk w
    JOIN ue ON ue.su = w.node
    WHERE w.depth < 8
      AND w.node <> w.start
      AND ue.du >= w.start
      AND (ue.du = w.start OR NOT list_contains(w.path, ue.du))
),
ucyc AS (
    SELECT path, array_to_string(path, ' -> ') AS cycle FROM walk WHERE node = start AND depth >= 3
),
cyc_edges AS (
    SELECT path[t.i] AS su, path[t.i + 1] AS du, cycle
    FROM ucyc, range(1, len(path)) AS t(i)
)
SELECT
    f.rule,
    m.src,
    m.dst,
    m.line,
    f.su || '->' || f.du || ' ' || f.n_ab || ' vs ' || f.du || '->' || f.su || ' ' || f.n_ba
        AS detail
FROM flow f
JOIN me m ON m.su = f.su AND m.du = f.du
UNION ALL
SELECT 'unit_cycle', su, du, 0, min(cycle) FROM cyc_edges GROUP BY su, du;

CREATE TABLE symbols (
    lang TEXT,
    symbol TEXT,
    kind TEXT,
    name TEXT,
    file TEXT,
    line INTEGER,
    end_line INTEGER
);

CREATE TABLE symbol_refs (
    lang TEXT,
    symbol TEXT,
    file TEXT,
    line INTEGER,
    role TEXT,
    caller TEXT
);

CREATE TABLE symbol_exclusions (
    lang TEXT,
    symbol TEXT,
    reason TEXT
);

CREATE VIEW v_dead_symbols AS
SELECT s.lang, s.kind, s.name, s.file, s.line, s.symbol
FROM symbols s
WHERE s.kind IN ('function', 'method', 'class', 'interface', 'type', 'enum', 'variable')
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
