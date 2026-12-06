CREATE TABLE course_lab_list_entries (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_course_lab_list_workspace_assignment UNIQUE (workspace_id, assignment_id)
);

CREATE INDEX ix_course_lab_list_workspace_position
    ON course_lab_list_entries (workspace_id, position);
