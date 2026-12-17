CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE IF NOT EXISTS users (
 id serial PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
 role text NOT NULL CHECK (role IN ('admin', 'editor', 'lector')),
 password text NOT NULL, must_change boolean NOT NULL DEFAULT true,
 disabled boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
 token text PRIMARY KEY, user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
 expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS revisions (
 project text NOT NULL, version integer NOT NULL, created_at timestamptz DEFAULT now(),
 network jsonb NOT NULL, PRIMARY KEY(project, version)
);
ALTER TABLE revisions ADD COLUMN IF NOT EXISTS author integer REFERENCES users;
CREATE OR REPLACE VIEW cable_routes AS
SELECT project, version, cable->>'id' AS id, line AS geom, ST_Length(line::geography) AS meters
FROM (SELECT DISTINCT ON (project) * FROM revisions ORDER BY project, version DESC) latest
CROSS JOIN LATERAL jsonb_array_elements(network->'cables') cable
CROSS JOIN LATERAL (
 SELECT ST_MakeLine(ST_SetSRID(ST_Point((pt->>1)::float, (pt->>0)::float),4326) ORDER BY n) AS line
 FROM jsonb_array_elements(cable->'points') WITH ORDINALITY AS p(pt,n)
) route;
