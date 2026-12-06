ALTER TYPE "public"."stage" ADD VALUE 'part' BEFORE 'plot';--> statement-breakpoint
ALTER TYPE "public"."stage" ADD VALUE 'ledger' BEFORE 'promo_shots';--> statement-breakpoint
CREATE TABLE "story_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"plot_artifact_id" uuid,
	"entry" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "story_ledger" ADD CONSTRAINT "story_ledger_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_ledger" ADD CONSTRAINT "story_ledger_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "story_ledger_episode" ON "story_ledger" USING btree ("episode_id");--> statement-breakpoint
CREATE INDEX "story_ledger_series_number" ON "story_ledger" USING btree ("series_id","number");