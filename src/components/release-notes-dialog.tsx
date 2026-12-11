'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import {
  Sparkles,
  Layers,
  CheckCircle2,
  PlusCircle,
  Filter,
  Truck,
  Users,
  ClipboardCheck,
  X,
  type LucideIcon,
} from 'lucide-react';
import { releaseNotesAckAction } from '@/app/actions';
import type { ReleaseCard, ReleaseIcon } from '@/lib/release-notes';

const icons: Record<ReleaseIcon, LucideIcon> = {
  sparkles: Sparkles,
  tabs: Layers,
  check: CheckCircle2,
  plus: PlusCircle,
  filter: Filter,
  truck: Truck,
  users: Users,
  clipboard: ClipboardCheck,
};

export function ReleaseNotesDialog({
  release,
}: {
  release: { id: string; title: string; cards: ReleaseCard[] };
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      if (sessionStorage.getItem('novidades-fechado') === release.id) return;
    } catch {
      // Storage may be unavailable; unread notes still open.
    }
    dialogRef.current?.showModal();
    titleRef.current?.focus();
  }, [release.id]);

  const rememberDismissal = () => {
    try {
      sessionStorage.setItem('novidades-fechado', release.id);
    } catch {
      // Closing must work even when storage is unavailable.
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="release-notes-dialog"
      aria-labelledby="novidades-titulo"
      onCancel={rememberDismissal}
      onClose={rememberDismissal}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        // Keep the boundary inside the modal, including browsers that tab to their chrome.
        const items = event.currentTarget.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
        );
        const first = items[0];
        const last = items[items.length - 1];
        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === titleRef.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <header className="release-notes-header">
        <h2 id="novidades-titulo" ref={titleRef} tabIndex={-1}>
          {release.title}
        </h2>
        <button
          type="button"
          className="button secondary release-notes-close"
          aria-label="Fechar novidades"
          onClick={() => {
            rememberDismissal();
            dialogRef.current?.close();
          }}
        >
          <X size={24} aria-hidden="true" />
        </button>
      </header>
      <div
        className="release-notes-body"
        role="region"
        aria-labelledby="novidades-titulo"
        tabIndex={0}
      >
        <ul className="release-notes-cards">
          {release.cards.map((card) => {
            const Icon = icons[card.icon];
            return (
              <li key={card.title}>
                <span className="release-notes-icon">
                  <Icon size={32} aria-hidden="true" />
                </span>
                <div>
                  <h3>{card.title}</h3>
                  <p>{card.text}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <form
        className="release-notes-footer"
        action={releaseNotesAckAction}
        onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          setError('');
          startTransition(async () => {
            try {
              await releaseNotesAckAction();
              dialogRef.current?.close();
            } catch {
              setChecked(false);
              setError('Não foi possível salvar agora. Tente de novo.');
            }
          });
        }}
      >
        <label className="release-notes-ack">
          <input
            type="checkbox"
            checked={checked}
            disabled={pending}
            onChange={(event) => {
              setChecked(event.currentTarget.checked);
              if (event.currentTarget.checked) event.currentTarget.form?.requestSubmit();
            }}
          />
          <span>Já li as novidades</span>
        </label>
        {error && <p role="alert">{error}</p>}
      </form>
    </dialog>
  );
}
