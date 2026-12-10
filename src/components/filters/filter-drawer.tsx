'use client';

import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { SlidersHorizontal, X } from 'lucide-react';

export function FilterDrawer({
  activeCount,
  resultCount,
  resultLabel,
  clearHref,
  footerNote,
  children,
}: {
  activeCount: number;
  resultCount?: number;
  resultLabel?: { one: string; many: string };
  clearHref: string;
  footerNote?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const backdropMouseDown = useRef(false);
  const [open, setOpen] = useState(false);
  const count =
    resultCount !== undefined && resultLabel
      ? `${resultCount} ${resultCount === 1 ? resultLabel.one : resultLabel.many}`
      : null;
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);
  const close = () => dialogRef.current?.close();
  const isBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return false;
    const box = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    );
  };
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="button secondary filter-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={titleId + '-dialog'}
        onClick={() => {
          dialogRef.current?.showModal();
          setOpen(true);
        }}
      >
        <SlidersHorizontal size={18} aria-hidden="true" />
        <span>Filtros{activeCount > 0 && ` (${activeCount})`}</span>
      </button>
      <dialog
        ref={dialogRef}
        id={titleId + '-dialog'}
        className="filter-drawer"
        aria-labelledby={titleId}
        onClose={() => {
          backdropMouseDown.current = false;
          setOpen(false);
          buttonRef.current?.focus();
        }}
        onMouseDown={(event) => {
          backdropMouseDown.current = isBackdrop(event);
        }}
        onClick={(event) => {
          const startedOnBackdrop = backdropMouseDown.current;
          backdropMouseDown.current = false;
          if (startedOnBackdrop && isBackdrop(event)) close();
        }}
      >
        <div className="filter-drawer-layout">
          <header className="filter-drawer-header">
            <h2 id={titleId}>Filtros</h2>
            <button
              type="button"
              className="button secondary filter-close"
              aria-label="Fechar filtros"
              onClick={close}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          <div className="filter-drawer-body">{children}</div>
          <footer className="filter-drawer-footer">
            {count !== null && (
              <span className="sr-only" aria-live="polite" aria-atomic="true">
                {count}
              </span>
            )}
            <Link className="text-link" href={clearHref}>
              Limpar filtros
            </Link>
            {footerNote}
            <button type="button" className="button primary" onClick={close}>
              {count === null ? 'Fechar' : `Mostrar ${count}`}
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}
