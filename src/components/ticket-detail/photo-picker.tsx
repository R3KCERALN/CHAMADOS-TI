'use client';

import { useId } from 'react';
import type { TicketPhoto } from '@/generated/prisma/client';
import { photoSelectionError } from '@/lib/ticket-photo-form';
import { ticketNumber } from '@/lib/labels';

export type PhotoMetadata = Pick<TicketPhoto, 'id' | 'kind' | 'mime' | 'commentId'>;

export function PhotoPicker({
  count,
  onCountChange,
  max = 3,
  disabled = false,
  required = false,
}: {
  count: number;
  onCountChange: (count: number) => void;
  max?: number;
  disabled?: boolean;
  required?: boolean;
}) {
  const id = useId();
  const error = photoSelectionError(count, max);
  return (
    <div className="field">
      <label htmlFor={id}>Fotos{required ? '' : ' (opcional)'}</label>
      <input
        id={id}
        type="file"
        name="photo"
        accept="image/jpeg,image/png,image/webp"
        multiple
        required={required}
        disabled={disabled}
        className="w-full min-w-0 file:mr-3 file:min-h-12"
        style={{ minHeight: 48 }}
        aria-describedby={`${id}-hint ${id}-count${error ? ` ${id}-error` : ''}`}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          const selected = event.currentTarget.files?.length ?? 0;
          event.currentTarget.setCustomValidity(photoSelectionError(selected, max));
          onCountChange(selected);
        }}
      />
      <p id={`${id}-hint`} className="muted small">
        JPEG, PNG ou WebP, até 4 MB por foto. Selecione até {max} foto{max === 1 ? '' : 's'}.
      </p>
      <p id={`${id}-count`} className="muted small" aria-live="polite">
        {count} de {max} fotos selecionadas.
      </p>
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function PhotoThumbnails({
  ticketId,
  number,
  photos,
}: {
  ticketId: string;
  number: number;
  photos: PhotoMetadata[];
}) {
  if (!photos.length) return null;
  return (
    <div className="flex flex-wrap gap-3">
      {photos.map((photo) => {
        const src = `/api/chamados/${ticketId}/fotos/${photo.id}`;
        return (
          <a
            key={photo.id}
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="block min-h-12 min-w-12 rounded-lg"
            title="Abrir foto em tamanho grande (nova aba)"
          >
            {/* Authenticated, private endpoint: use the original URL without image optimization. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src}
              alt={`Foto do chamado ${ticketNumber(number)}`}
              loading="lazy"
              width={96}
              height={96}
              className="h-24 w-24 rounded-lg object-cover"
            />
          </a>
        );
      })}
    </div>
  );
}
