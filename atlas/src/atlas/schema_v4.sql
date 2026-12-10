CREATE TABLE doc_refs (
    doc TEXT,
    line INTEGER,
    kind TEXT,
    target TEXT,
    ok BOOLEAN
);

CREATE TABLE config_refs (
    source TEXT,
    line INTEGER,
    kind TEXT,
    target TEXT,
    ok BOOLEAN
);

CREATE VIEW v_doc_drift AS
SELECT doc, line, kind, target FROM doc_refs WHERE NOT ok;

CREATE VIEW v_config_drift AS
SELECT source, line, kind, target FROM config_refs WHERE NOT ok;
