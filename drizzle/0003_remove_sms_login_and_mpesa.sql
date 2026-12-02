ALTER TABLE "wishlists" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "wishlists" CASCADE;--> statement-breakpoint
DROP INDEX "payments_provider_ref_uq";--> statement-breakpoint
DROP INDEX "user_phone_number_uq";--> statement-breakpoint
ALTER TABLE "payments" DROP COLUMN "provider_ref";--> statement-breakpoint
ALTER TABLE "payments" DROP COLUMN "payer_phone";--> statement-breakpoint
ALTER TABLE "payments" DROP COLUMN "raw";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "phone_number";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "phone_number_verified";