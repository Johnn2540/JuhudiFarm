ALTER TABLE "orders" ADD COLUMN "plan_deposit_kes" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "hide_price" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_plan_deposit_nonneg" CHECK ("orders"."plan_deposit_kes" IS NULL OR "orders"."plan_deposit_kes" >= 0);