'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
async function reducePhoto(form: FormData) {
  const photo = form.get('photo');
  if (!(photo instanceof File)) return;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.85),
    );
    if (blob) form.set('photo', blob, photo.name.replace(/\.[^.]*$/, '') + '.jpg');
  } catch {
    // Keep the original; the server validates unsupported or corrupt images.
  } finally {
    bitmap?.close();
  }
}
export function OffTicketUseForm({ itemId, requestId }: { itemId: string; requestId: string }) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      className="form-stack"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setPending(true);
        setError('');
        const form = new FormData(event.currentTarget);
        try {
          await reducePhoto(form);
          const response = await fetch('/api/estoque/uso-avulso', { method: 'POST', body: form });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Não foi possível registrar.');
          router.push('/estoque?aba=materiais');
          router.refresh();
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Não foi possível registrar. Tente novamente.');
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="requestId" value={requestId} />
      <label>
        Quantidade
        <input name="quantity" inputMode="decimal" required />
      </label>
      <label>
        Observação
        <textarea name="note" maxLength={500} />
      </label>
      <label>
        Foto da autorização
        <input
          type="file"
          name="photo"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          required
        />
      </label>
      <p>JPEG, PNG ou WebP, até 4 MB.</p>
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      <button className="button primary" disabled={pending}>
        {pending ? 'Enviando…' : 'Registrar uso'}
      </button>
    </form>
  );
}
