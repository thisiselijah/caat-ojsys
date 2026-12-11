-- Sessions ended by logging out (src/lib/session.ts deleteSession), checked by getCurrentUser.
CREATE TABLE "revoked_sessions" (
	"sid" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
