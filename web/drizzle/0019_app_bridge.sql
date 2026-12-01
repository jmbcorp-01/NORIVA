CREATE TABLE "app_logins" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"challenge" text NOT NULL,
	"payload" jsonb NOT NULL,
	"next" text DEFAULT '/' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_devices" (
	"token" text PRIMARY KEY NOT NULL,
	"reader_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "pushed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "push_devices" ADD CONSTRAINT "push_devices_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_devices_reader" ON "push_devices" USING btree ("reader_id");--> statement-breakpoint
CREATE INDEX "notifications_push" ON "notifications" USING btree ("pushed_at","created_at");--> statement-breakpoint
-- 이미 있던 알림은 푸시하지 않아요 (푸시를 켤 때 옛 알림이 한꺼번에 가지 않게)
UPDATE "notifications" SET "pushed_at" = "created_at" WHERE "created_at" <= now();
