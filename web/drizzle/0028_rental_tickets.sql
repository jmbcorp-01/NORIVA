CREATE TABLE "episode_rentals" (
	"reader_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_rentals_reader_id_episode_id_pk" PRIMARY KEY("reader_id","episode_id")
);
--> statement-breakpoint
CREATE TABLE "rental_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reader_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" text NOT NULL,
	"ref_id" text,
	"coins_paid" integer DEFAULT 0 NOT NULL,
	"coins_free" integer DEFAULT 0 NOT NULL,
	"balance_after" integer NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rental_wallets" (
	"reader_id" uuid PRIMARY KEY NOT NULL,
	"tickets" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "series" ADD COLUMN "rental" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "episode_rentals" ADD CONSTRAINT "episode_rentals_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "episode_rentals" ADD CONSTRAINT "episode_rentals_episode_id_episodes_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_transactions" ADD CONSTRAINT "rental_transactions_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rental_wallets" ADD CONSTRAINT "rental_wallets_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rental_transactions_idem" ON "rental_transactions" USING btree ("reader_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "rental_transactions_reader_at" ON "rental_transactions" USING btree ("reader_id","created_at");--> statement-breakpoint
-- 패스 화면에 약속한 '매달 선공개용 등불 10개'를 지금까지 주지 못한 결제에 지급해요 (환불된 결제는 빼요).
-- 키(pass:거래 번호)가 앞으로의 자동 지급과 같아서 두 번 들어가지 않아요.
DO $$
DECLARE
	p record;
	w record;
BEGIN
	FOR p IN SELECT id, reader_id, store_transaction_id FROM payments WHERE kind = 'pass' AND store = 'creem' AND status = 'paid' AND amount_minor > 0 AND reader_id IS NOT NULL ORDER BY created_at LOOP
		INSERT INTO coin_wallets (reader_id) VALUES (p.reader_id) ON CONFLICT DO NOTHING;
		SELECT paid, free INTO w FROM coin_wallets WHERE reader_id = p.reader_id FOR UPDATE;
		INSERT INTO coin_transactions (reader_id, delta_free, reason, ref_id, balance_after, idempotency_key)
			VALUES (p.reader_id, 10, 'pass', p.id::text, w.paid + w.free + 10, 'pass:' || p.store_transaction_id) ON CONFLICT DO NOTHING;
		IF FOUND THEN
			UPDATE coin_wallets SET free = free + 10, updated_at = now() WHERE reader_id = p.reader_id;
		END IF;
	END LOOP;
END $$;
