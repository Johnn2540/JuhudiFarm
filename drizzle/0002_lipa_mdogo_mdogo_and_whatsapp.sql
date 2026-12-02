CREATE TYPE "public"."payment_plan" AS ENUM('full', 'installments');--> statement-breakpoint
CREATE TYPE "public"."plan_frequency" AS ENUM('weekly', 'monthly');--> statement-breakpoint
ALTER TYPE "public"."order_source" ADD VALUE 'whatsapp';--> statement-breakpoint
CREATE TABLE "order_installments" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"due_date" date NOT NULL,
	"amount_kes" integer NOT NULL,
	"paid_kes" integer DEFAULT 0 NOT NULL,
	"reminded_at" timestamp with time zone,
	CONSTRAINT "order_installments_amounts" CHECK ("order_installments"."amount_kes" > 0 AND "order_installments"."paid_kes" >= 0 AND "order_installments"."paid_kes" <= "order_installments"."amount_kes")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_plan" "payment_plan" DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "plan_deposit_percent" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "plan_frequency" "plan_frequency";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "plan_count" integer;--> statement-breakpoint
ALTER TABLE "order_installments" ADD CONSTRAINT "order_installments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_installments_order_seq_uq" ON "order_installments" USING btree ("order_id","seq");--> statement-breakpoint
CREATE INDEX "order_installments_due_idx" ON "order_installments" USING btree ("due_date");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_plan_complete" CHECK ("orders"."payment_plan" = 'full' OR ("orders"."plan_deposit_percent" IS NOT NULL AND "orders"."plan_frequency" IS NOT NULL AND "orders"."plan_count" IS NOT NULL));