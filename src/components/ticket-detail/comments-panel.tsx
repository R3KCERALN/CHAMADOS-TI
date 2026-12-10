import { ticketAction } from '@/app/actions';
import { ActionForm, Submit } from '@/components/form';
import { Hidden } from './hidden';
import { MessageSquareText } from 'lucide-react';
import { formatDate } from '@/lib/labels';
import { Pagination } from '@/components/pagination';
import type { SearchParams } from '@/lib/period';

export function CommentsPanel({
  id,
  comments,
  total,
  search,
  commentsPage,
}: {
  id: string;
  comments: { id: string; author: { name: string }; createdAt: Date; content: string }[];
  total: number;
  search: SearchParams;
  commentsPage: number;
}) {
  return (
    <section className="panel padded">
      <div className="section-title">
        <MessageSquareText size={19} />
        <h2>
          Comentários <span className="count-pill">{total}</span>
        </h2>
      </div>
      <div className="comments">
        {comments.length ? (
          comments.map((comment) => (
            <article className="comment" key={comment.id}>
              <div className="comment-header">
                <strong>{comment.author.name}</strong>
                <time dateTime={comment.createdAt.toISOString()}>
                  {formatDate(comment.createdAt)}
                </time>
              </div>
              <p>{comment.content}</p>
            </article>
          ))
        ) : (
          <p className="muted small">
            Alguma informação a acrescentar? Deixe um comentário para o atendimento.
          </p>
        )}
      </div>
      <Pagination
        path={`/chamados/${id}`}
        params={search}
        page={commentsPage}
        total={total}
        size={20}
        keyName="comentarios"
      />
      <ActionForm action={ticketAction}>
        <Hidden id={id} intent="comment" />
        <div className="field">
          <label htmlFor="content">Adicionar comentário</label>
          <textarea
            id="content"
            name="content"
            rows={3}
            maxLength={3000}
            required
            placeholder="Compartilhe uma atualização ou detalhe importante…"
          />
        </div>
        <Submit className="button secondary button-large">Enviar comentário</Submit>
      </ActionForm>
    </section>
  );
}
