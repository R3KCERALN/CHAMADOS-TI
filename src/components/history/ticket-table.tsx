import Link from 'next/link';
import { formatDate, ticketNumber } from '@/lib/labels';
import type { listTicketHistory } from '@/lib/ticket-history';
import styles from './history.module.css';

export function TicketHistoryTable({
  items,
  total,
}: {
  items: Awaited<ReturnType<typeof listTicketHistory>>['items'];
  total: number;
}) {
  return (
    <section className="panel list-panel">
      <div className="section-heading">
        <h2>Histórico de chamados</h2>
        <span className="muted small">
          {total} {total === 1 ? 'chamado resolvido' : 'chamados resolvidos'}
        </span>
      </div>
      {items.length ? (
        <table className={styles.table} role="table">
          <caption className={styles.visuallyHidden}>
            Chamados por data de resolução, do mais recente para o mais antigo
          </caption>
          <thead role="rowgroup">
            <tr role="row">
              {[
                'Número',
                'Descrição',
                'Categoria',
                'Técnico responsável',
                'Papel',
                'Data de resolução',
              ].map((label) => (
                <th key={label} scope="col" role="columnheader">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {items.map((item) => (
              <tr key={item.id} role="row">
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">
                    Número
                  </span>
                  {item.canOpen ? (
                    <Link className={styles.ticketLink} href={`/chamados/${item.id}`}>
                      {ticketNumber(item.number)}
                    </Link>
                  ) : (
                    <>
                      <strong>{ticketNumber(item.number)}</strong>
                      <span className="muted">Sem acesso ao detalhe</span>
                    </>
                  )}
                </td>
                <td role="cell" className={styles.description}>
                  <span className={styles.cellLabel} aria-hidden="true">
                    Descrição
                  </span>
                  {item.description}
                </td>
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">
                    Categoria
                  </span>
                  {item.category?.name || 'Sem categoria'}
                </td>
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">
                    Técnico responsável
                  </span>
                  {item.assignee?.name || '—'}
                </td>
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">
                    Papel
                  </span>
                  {item.role === 'RESPONSAVEL' ? 'Responsável' : 'Apoio'}
                </td>
                <td role="cell">
                  <span className={styles.cellLabel} aria-hidden="true">
                    Data de resolução
                  </span>
                  <time dateTime={item.resolvedAt.toISOString()}>
                    {formatDate(item.resolvedAt)}
                  </time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty">
          <h3>Nenhum chamado resolvido nesta visualização</h3>
          <p>Altere o período ou os filtros para consultar outros atendimentos.</p>
        </div>
      )}
    </section>
  );
}
