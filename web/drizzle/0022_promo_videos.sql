CREATE TYPE "public"."promo_status" AS ENUM('drafting', 'picking', 'rendering', 'review', 'approved', 'rejected', 'failed');--> statement-breakpoint
ALTER TYPE "public"."stage" ADD VALUE 'promo_shots';--> statement-breakpoint
ALTER TYPE "public"."stage" ADD VALUE 'promo_render';--> statement-breakpoint
CREATE TABLE "promo_videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"status" "promo_status" DEFAULT 'drafting' NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cover_key" text DEFAULT '' NOT NULL,
	"error" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "promo_videos" ADD CONSTRAINT "promo_videos_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promo_videos_series" ON "promo_videos" USING btree ("series_id","created_at");