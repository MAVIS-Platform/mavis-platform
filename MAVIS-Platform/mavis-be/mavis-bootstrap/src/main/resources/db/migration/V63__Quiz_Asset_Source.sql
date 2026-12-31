SET lock_timeout = '30s';

ALTER TABLE course_quiz_assets
    ADD COLUMN source_asset_id UUID REFERENCES course_quiz_assets(id) ON DELETE SET NULL;

CREATE INDEX ix_course_quiz_assets_source_asset
    ON course_quiz_assets(source_asset_id);
