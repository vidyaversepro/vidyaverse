-- F4 Phase 2: parents sign in with a one-time code sent to their phone.
ALTER TABLE "users" ADD COLUMN "phone_number" VARCHAR(20);
ALTER TABLE "users" ADD COLUMN "phone_number_verified" BOOLEAN DEFAULT false;
CREATE UNIQUE INDEX "users_phone_number_key" ON "users"("phone_number");
