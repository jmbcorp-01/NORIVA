ALTER TABLE "coin_products" ADD COLUMN "creem_product_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "coin_products" ADD COLUMN "price_usd_cents" integer DEFAULT 0 NOT NULL;