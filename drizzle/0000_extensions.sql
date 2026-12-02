-- Extensions used by the schema. Neon supports both.
-- pg_trgm: fuzzy/typo-tolerant product name search (GIN trigram index on products.name).
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
-- pgcrypto: gen_random_uuid() (built into Postgres 13+, kept for older/self-hosted servers).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
