'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ticketAction } from '@/app/actions';
import { PhotoPicker, PhotoThumbnails, type PhotoMetadata } from './photo-picker';
import { photoUploadError } from '@/lib/ticket-photo-form';
import { MessageSquareText } from 'lucide-react';
import { formatDate } from '@/lib/labels';
import { Pagination } from '@/components/pagination';
import type { SearchParams } from '@/lib/period';

export function CommentsPanel({
  id,
  number,
  comments,
  total,
  search,
  commentsPage,
}: {
  id: string;
  number: number;
  comments: {
    id: string;
    author: { name: string };
    createdAt: Date;
    content: string;
    photos: PhotoMetadata[];
  }[];
  total: number;
  search: SearchParams;
  commentsPage: number;
}) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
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
              {comment.content && <p>{comment.content}</p>}
              <PhotoThumbnails ticketId={id} number={number} photos={comment.photos} />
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
      <form
        className="form-stack"
        aria-busy={pending}
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy.current) return;
          const formElement = event.currentTarget;
          const form = new FormData(formElement);
          busy.current = true;
          setPending(true);
          setError('');
          setSuccess('');
          try {
            if (count) {
              form.set('intent', 'comentario');
              const response = await fetch(`/api/chamados/${id}/fotos`, {
                method: 'POST',
                body: form,
                credentials: 'same-origin',
              });
              if (!response.ok) throw new Error(photoUploadError(await response.text()));
              setSuccess('Atualização registrada.');
            } else {
              // The multipart endpoint requires photos; retain the existing text-only action.
              form.delete('photo');
              form.set('intent', 'comment');
              form.set('ticketId', id);
              const result = await ticketAction({}, form);
              if (result.error) throw new Error(result.error);
              setSuccess(result.success ?? 'Atualização registrada.');
            }
            formElement.reset();
            setCount(0);
            router.refresh();
          } catch (error) {
            setError(
              error instanceof Error
                ? error.message
                : 'Não foi possível enviar o comentário. Tente novamente.',
            );
          } finally {
            busy.current = false;
            setPending(false);
          }
        }}
      >
        <div className="field">
          <label htmlFor="content">Adicionar comentário</label>
          <textarea
            id="content"
            name="content"
            rows={3}
            maxLength={3000}
            required={count === 0}
            disabled={pending}
            placeholder="Compartilhe uma atualização ou detalhe importante…"
          />
        </div>
        <PhotoPicker count={count} onCountChange={setCount} disabled={pending} />
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {success && (
          <p className="notice success" role="status">
            {success}
          </p>
        )}
        <button
          type="submit"
          className="button secondary button-large"
          style={{ minHeight: 48 }}
          disabled={pending || count > 3}
        >
          {pending ? 'Enviando…' : 'Enviar comentário'}
        </button>
      </form>
    </section>
  );
}
