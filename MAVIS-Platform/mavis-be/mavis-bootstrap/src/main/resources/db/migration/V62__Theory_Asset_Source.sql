SET lock_timeout = '30s';

ALTER TABLE theory_assets
    ADD COLUMN source_asset_id UUID REFERENCES theory_assets(id) ON DELETE SET NULL;

CREATE INDEX ix_theory_assets_source_asset ON theory_assets(source_asset_id);
