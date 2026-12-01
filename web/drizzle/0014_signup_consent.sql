CREATE TABLE "reader_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reader_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"agreed" boolean NOT NULL,
	"version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "terms_version" text;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "terms_agreed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "marketing_agreed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "night_push_agreed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reader_consents" ADD CONSTRAINT "reader_consents_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reader_consents_reader_idx" ON "reader_consents" USING btree ("reader_id","created_at");