CREATE TABLE security_issues (
    rule TEXT,
    severity TEXT,
    file TEXT,
    line INTEGER,
    detail TEXT
);

CREATE TABLE perf_issues (
    rule TEXT,
    severity TEXT,
    file TEXT,
    line INTEGER,
    detail TEXT
);

CREATE TABLE a11y_issues (
    rule TEXT,
    severity TEXT,
    file TEXT,
    line INTEGER,
    detail TEXT
);

CREATE TABLE prod_errors (
    source TEXT,
    file TEXT,
    line INTEGER,
    count INTEGER,
    message TEXT,
    last_seen TEXT
);

CREATE VIEW v_security_issues AS
SELECT rule, severity, file, line, detail FROM security_issues;

CREATE VIEW v_perf_issues AS
SELECT rule, severity, file, line, detail FROM perf_issues;

CREATE VIEW v_a11y_issues AS
SELECT rule, severity, file, line, detail FROM a11y_issues;

CREATE VIEW v_prod_errors AS
SELECT source, file, line, count, message, last_seen FROM prod_errors;
