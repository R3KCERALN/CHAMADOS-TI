import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { ticketAction } from '@/app/actions';
import { ActionForm, Submit } from '@/components/form';
import { actionBarKind } from '@/lib/ticket-action';
import { tabHref } from '@/lib/ticket-tabs';
import { Hidden } from './hidden';
import type { TicketStatus } from '@/generated/prisma/client';

export function ActionBar({
  id,
  status,
  canClaim,
  editable,
}: {
  id: string;
  status: TicketStatus;
  canClaim: boolean;
  editable: boolean;
}) {
  const kind = actionBarKind({ status, canClaim, editable });
  if (!kind) return null;
  return (
    <div className="ticket-action-bar">
      {kind === 'claim' && (
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="claim" />
          <Submit className="button primary button-large">Assumir chamado</Submit>
        </ActionForm>
      )}
      {kind === 'resume' && (
        <ActionForm action={ticketAction}>
          <Hidden id={id} intent="status" />
          <input type="hidden" name="status" value="EM_ATENDIMENTO" />
          <Submit className="button primary button-large">Retomar atendimento</Submit>
        </ActionForm>
      )}
      {kind === 'resolve' && (
        <Link
          href={`${tabHref(id, 'atendimento')}#resolver`}
          className="button primary button-large"
        >
          <CheckCircle2 size={17} aria-hidden="true" />
          Resolver chamado
        </Link>
      )}
    </div>
  );
}
