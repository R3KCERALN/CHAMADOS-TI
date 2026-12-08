import Link from 'next/link';
import { ClipboardList, History, Info } from 'lucide-react';
import { tabHref, ticketTabLabels, type TicketTab } from '@/lib/ticket-tabs';

function countNoun(tab: TicketTab, count: number) {
  if (tab === 'atendimento') return count === 1 ? 'comentário' : 'comentários';
  return count === 1 ? 'evento' : 'eventos';
}

const icons = { atendimento: ClipboardList, historico: History, detalhes: Info };

export function TabsNav({
  ticketId,
  active,
  tabs,
  counts,
}: {
  ticketId: string;
  active: TicketTab;
  tabs: TicketTab[];
  counts: { comments: number; events: number };
}) {
  return (
    <nav className="tabs ticket-tabs" aria-label="Seções do chamado">
      {tabs.map((tab) => {
        const Icon = icons[tab];
        const count =
          tab === 'atendimento' ? counts.comments : tab === 'historico' ? counts.events : 0;
        return (
          <Link
            key={tab}
            href={tabHref(ticketId, tab)}
            aria-current={active === tab ? 'page' : undefined}
          >
            <Icon size={22} aria-hidden="true" />
            <span>
              {ticketTabLabels[tab]}
              {count > 0 && (
                <>
                  <span className="ticket-tab-count" aria-hidden="true">
                    {count}
                  </span>
                  <span className="sr-only">
                    , {count} {countNoun(tab, count)}
                  </span>
                </>
              )}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
