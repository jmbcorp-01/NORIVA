CREATE TABLE "web_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reader_id" uuid,
	"product_id" uuid NOT NULL,
	"order_name" text NOT NULL,
	"amount_krw" integer NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"payment_key" text,
	"payment_id" uuid,
	"fail_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "web_orders" ADD CONSTRAINT "web_orders_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "web_orders_reader" ON "web_orders" USING btree ("reader_id","created_at");