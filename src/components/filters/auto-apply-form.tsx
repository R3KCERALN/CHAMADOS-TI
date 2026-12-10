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

const FilterValidationContext = createContext<string | null>(null);
export function FilterValidationMessage() {
  const error = useContext(FilterValidationContext);
  return error ? (
    <p className="notice error" role="alert">
      {error}
    </p>
  ) : null;
}

const FilterResetContext = createContext({ version: 0, query: '' });
// Reset fields only when the server snapshot matches the external URL being restored.
// Own applies and later refreshes retain the already-applied version and newer edits.
export function UrlSyncedFields({
  children,
  serverQuery,
}: {
  children: ReactNode;
  serverQuery: string;
}) {
  const reset = useContext(FilterResetContext);
  const [appliedVersion, setAppliedVersion] = useState(reset.version);
  const query = buildFilterQuery(new URLSearchParams(serverQuery), { drop: [] });
  if (reset.version !== appliedVersion && query === reset.query) {
    setAppliedVersion(reset.version);
  }
  return <Fragment key={appliedVersion}>{children}</Fragment>;
}

export function AutoApplyForm({
  path,
  debounceMs = 500,
  validate,
  validationInChildren = false,
  children,
  className,
}: {
  path: string;
  debounceMs?: number;
  validate?: (data: FormData) => string | null;
  validationInChildren?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const router = useRouter();
  const search = useSearchParams().toString();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState(() => ({
    version: 0,
    query: buildFilterQuery(new URLSearchParams(search), { drop: [] }),
  }));
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = useRef(buildFilterQuery(new URLSearchParams(search), { drop: [] }));
  const previousSearch = useRef(search);
  const inFlight = useRef<string | null>(null);
  const latest = useRef<string | null>(null);
  const composing = useRef(false);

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
    if (previousSearch.current !== search) {
      previousSearch.current = search;
      current.current = query;
      if (query !== inFlight.current) {
        clearTimeout(timer.current);
        latest.current = null;
        inFlight.current = null;
        // External URL navigation resets field state; an own apply preserves newer edits.
        setReset((previous) => ({ version: previous.version + 1, query }));
        setError(null);
      }
    }
    if (!pending) {
      inFlight.current = null;
      drain();
    }
  }, [search, pending, drain]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const apply = () => {
    clearTimeout(timer.current);
    if (!formRef.current || composing.current) return;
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
  const scheduleApply = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(apply, debounceMs);
  };

  return (
    <FilterResetContext value={reset}>
      <FilterValidationContext value={error}>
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
            if (target instanceof HTMLSelectElement) {
              // LocationFilter first commits both the company and its cleared unit.
              queueMicrotask(apply);
            } else if (target instanceof HTMLInputElement && target.type === 'date') {
              scheduleApply();
            }
          }}
          onInput={(event) => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
              clearTimeout(timer.current);
              if (!composing.current && !(event.nativeEvent as InputEvent).isComposing)
                scheduleApply();
            }
          }}
          onCompositionStart={(event) => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
              composing.current = true;
              clearTimeout(timer.current);
            }
          }}
          onCompositionEnd={(event) => {
            if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
              composing.current = false;
              scheduleApply();
            }
          }}
          onKeyDown={(event) => {
            if (
              event.target instanceof HTMLInputElement &&
              event.target.type === 'search' &&
              event.key === 'Enter' &&
              (composing.current || event.nativeEvent.isComposing)
            )
              event.preventDefault();
          }}
        >
          {children}
          {!validationInChildren && <FilterValidationMessage />}
          <noscript>
            <button className="button secondary">Aplicar</button>
          </noscript>
        </form>
      </FilterValidationContext>
    </FilterResetContext>
  );
}
