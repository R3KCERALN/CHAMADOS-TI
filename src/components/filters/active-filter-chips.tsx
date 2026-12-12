import Link from 'next/link';
import { X } from 'lucide-react';

export function ActiveFilterChips({
  chips,
}: {
  chips: { id: string; label: string; href: string }[];
}) {
  if (!chips.length) return null;
  return (
    <ul className="active-filter-chips" aria-label="Filtros ativos">
      {chips.map(({ id, label, href }) => (
        <li key={id}>
          <Link href={href} aria-label={`Remover filtro ${label}`}>
            <span>{label}</span>
            <X size={16} aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
