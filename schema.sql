-- Tables are created automatically by server.js at startup.
-- Keep this file for reference; no manual SQL execution is required.
CREATE TABLE IF NOT EXISTS cctv_frames (
  id BIGSERIAL PRIMARY KEY,
  day_key DATE NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  players JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS cctv_frames_day_time_idx ON cctv_frames(day_key, recorded_at);
CREATE TABLE IF NOT EXISTS cctv_events (
  id BIGSERIAL PRIMARY KEY,
  day_key DATE NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS cctv_events_day_time_idx ON cctv_events(day_key, recorded_at);
