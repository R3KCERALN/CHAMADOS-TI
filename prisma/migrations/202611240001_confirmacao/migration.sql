-- Double confirmation of closure: a resolved ticket waits for the requester (72 h), then closes automatically.
-- Existing rows are not backfilled: NULL means "no confirmation flow" (legacy and already-closed tickets).
BEGIN;
CREATE TYPE "TicketConfirmation" AS ENUM ('PENDENTE','CONFIRMADA','AUTOMATICA');
ALTER TABLE "Ticket"
 ADD COLUMN "confirmationStatus" "TicketConfirmation",
 ADD COLUMN "confirmationDueAt" TIMESTAMP(3),
 ADD COLUMN "confirmedAt" TIMESTAMP(3),
 ADD COLUMN "confirmationReminderAt" TIMESTAMP(3);
ALTER TYPE "EventType" ADD VALUE 'CONFIRMADO';
ALTER TYPE "EventType" ADD VALUE 'CONFIRMADO_AUTOMATICO';
ALTER TYPE "EventType" ADD VALUE 'CONFIRMACAO_LEMBRETE';
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_confirmation_check" CHECK (
 CASE
  WHEN "confirmationStatus" IS NULL THEN
   "confirmationDueAt" IS NULL AND "confirmedAt" IS NULL AND "confirmationReminderAt" IS NULL
  WHEN "confirmationStatus"='PENDENTE' THEN
   status='RESOLVIDO' AND "confirmationDueAt" IS NOT NULL AND "confirmedAt" IS NULL
  ELSE
   status='RESOLVIDO' AND "confirmedAt" IS NOT NULL AND "confirmationDueAt" IS NULL
 END
);
CREATE INDEX "Ticket_confirmation_pending_idx" ON "Ticket"("confirmationDueAt") WHERE "confirmationStatus"='PENDENTE';
COMMIT;
