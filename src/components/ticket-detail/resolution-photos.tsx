'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Camera } from 'lucide-react';
import { PhotoPicker, PhotoThumbnails, type PhotoMetadata } from './photo-picker';
import { photoUploadError } from '@/lib/ticket-photo-form';

export function ResolutionPhotos({
  id,
  number,
  photos,
  canUpload,
}: {
  id: string;
  number: number;
  photos: PhotoMetadata[];
  canUpload: boolean;
}) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [count, setCount] = useState(0);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const remaining = Math.max(0, 3 - photos.length);
  return (
    <section className="panel padded">
      <div className="section-title">
        <Camera size={19} aria-hidden="true" />
        <h2>Fotos da resolução</h2>
      </div>
      {photos.length ? (
        <PhotoThumbnails ticketId={id} number={number} photos={photos} />
      ) : (
        <p className="muted small">Nenhuma foto da resolução anexada.</p>
      )}
      {canUpload && remaining > 0 && (
        <form
          className="form-stack mt-5"
          aria-busy={pending}
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy.current) return;
            const formElement = event.currentTarget;
            const form = new FormData(formElement);
            form.set('intent', 'resolucao');
            busy.current = true;
            setPending(true);
            setError('');
            setSuccess(false);
            try {
              const response = await fetch(`/api/chamados/${id}/fotos`, {
                method: 'POST',
                body: form,
                credentials: 'same-origin',
              });
              if (!response.ok) throw new Error(photoUploadError(await response.text()));
              formElement.reset();
              setCount(0);
              setSuccess(true);
              router.refresh();
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : 'Não foi possível enviar as fotos. Tente novamente.',
              );
            } finally {
              busy.current = false;
              setPending(false);
            }
          }}
        >
          <PhotoPicker
            count={count}
            onCountChange={setCount}
            max={remaining}
            disabled={pending}
            required
          />
          <button
            type="submit"
            className="button secondary button-large"
            style={{ minHeight: 48 }}
            disabled={pending || count === 0 || count > remaining}
          >
            {pending ? 'Enviando…' : 'Enviar fotos da resolução'}
          </button>
        </form>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="notice success" role="status">
          Fotos da resolução enviadas.
        </p>
      )}
    </section>
  );
}
