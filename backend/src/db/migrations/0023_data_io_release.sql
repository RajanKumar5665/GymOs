UPDATE platform.module_catalog SET release_state = 'BETA'
WHERE key = 'data_io' AND release_state = 'COMING_SOON';
INSERT INTO platform.module_dependencies (module_key, requires_key)
VALUES ('data_io','members') ON CONFLICT DO NOTHING;
