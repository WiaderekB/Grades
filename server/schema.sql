CREATE TABLE IF NOT EXISTS metadata (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL CHECK (revision > 0)
);

CREATE TABLE IF NOT EXISTS semesters (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    year TEXT NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL CHECK (end >= start)
);

CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY NOT NULL,
    yaml TEXT NOT NULL,
    definition TEXT NOT NULL CHECK (json_valid(definition))
);

CREATE TABLE IF NOT EXISTS semester_courses (
    semester TEXT NOT NULL REFERENCES semesters(id) ON DELETE CASCADE,
    course TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (semester, course)
);

CREATE TABLE IF NOT EXISTS journal_records (
    semester TEXT NOT NULL,
    course TEXT NOT NULL,
    route TEXT NOT NULL,
    PRIMARY KEY (semester, course),
    FOREIGN KEY (semester, course) REFERENCES semester_courses(semester, course) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS scores (
    semester TEXT NOT NULL,
    course TEXT NOT NULL,
    field TEXT NOT NULL,
    points REAL NOT NULL CHECK (points >= 0),
    PRIMARY KEY (semester, course, field),
    FOREIGN KEY (semester, course) REFERENCES journal_records(semester, course) ON DELETE CASCADE
);
