-- When a question was last reserved. Reservations older than the longest possible request stop counting
-- against the monthly limit (left by a crash). Existing rows start from when they were created.
ALTER TABLE "UsageRecord" ADD COLUMN "reservedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "UsageRecord" SET "reservedAt" = "createdAt";
