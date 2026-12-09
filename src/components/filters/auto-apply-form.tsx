'use client';

import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { buildFilterQuery } from '@/lib/filter-query';

const FilterResetContext = createContext(0);
// Remount only fields on external URL changes, including controlled LocationFilter.
// The dialog itself must stay mounted through every navigation and refresh.
export function UrlSyncedFields({ children }: { children: ReactNode }) {
  const resetKey = useContext(FilterResetContext);
  return <Fragment key={resetKey}>{children}</Fragment>;
}

export function AutoApplyForm({
  path,
  debounceMs = 500,
  validate,
  children,
  className,
}: {
  path: string;
  debounceMs?: number;
  validate?: (data: FormData) => string | null;
  children: ReactNode;
  className?: string;
}) {
  const router = useRouter();
  const search = useSearchParams().toString();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = useRef(buildFilterQuery(new URLSearchParams(search), { drop: [] }));
  const previousSearch = useRef(search);
  const previousChildren = useRef(children);
  const awaitingServerFields = useRef(false);
  const inFlight = useRef<string | null>(null);
  const latest = useRef<string | null>(null);

  const drain = useCallback(() => {
    if (inFlight.current !== null || latest.current === null) return;
    const query = latest.current;
    latest.current = null;
    if (query === current.current) return;
    // Set synchronously: a second event can arrive before React renders pending=true.
    inFlight.current = query;
    startTransition(() => router.replace(`${path}${query ? `?${query}` : ''}`, { scroll: false }));
  }, [path, router, startTransition]);

  useEffect(() => {
    const query = buildFilterQuery(new URLSearchParams(search), { drop: [] });
    const serverFieldsChanged = previousChildren.current !== children;
    previousChildren.current = children;
    if (previousSearch.current !== search) {
      previousSearch.current = search;
      current.current = query;
      if (query !== inFlight.current) {
        clearTimeout(timer.current);
        latest.current = null;
        inFlight.current = null;
        // External URL navigation resets field state; an own apply preserves newer edits.
        awaitingServerFields.current = !serverFieldsChanged;
        setResetKey((version) => version + 1);
        setError(null);
      }
    }
    // Back/forward can update useSearchParams before the cached server children.
    // Reset again when that payload arrives, then leave later live refreshes alone.
    if (awaitingServerFields.current && serverFieldsChanged) {
      awaitingServerFields.current = false;
      setResetKey((version) => version + 1);
    }
    if (!pending) {
      inFlight.current = null;
      drain();
    }
  }, [search, pending, drain, children]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const apply = () => {
    clearTimeout(timer.current);
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    const message = validate?.(data) ?? null;
    setError(message);
    if (message) {
      latest.current = null;
      return;
    }
    latest.current = buildFilterQuery(
      Array.from(data, ([key, value]): [string, string] => [
        key,
        typeof value === 'string' ? value : '',
      ]),
    );
    drain();
  };

  return (
    <FilterResetContext value={resetKey}>
      <form
        ref={formRef}
        method="get"
        action={path}
        className={className}
        aria-busy={pending}
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
        onChange={(event) => {
          const target = event.target;
          if (
            target instanceof HTMLSelectElement ||
            (target instanceof HTMLInputElement && target.type === 'date')
          ) {
            // LocationFilter first commits both the company and its cleared unit.
            queueMicrotask(apply);
          }
        }}
        onInput={(event) => {
          if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
            clearTimeout(timer.current);
            timer.current = setTimeout(apply, debounceMs);
          }
        }}
      >
        {children}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <noscript>
          <button className="button secondary">Aplicar</button>
        </noscript>
      </form>
    </FilterResetContext>
  );
}
