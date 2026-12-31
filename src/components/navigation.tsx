'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useStockCount } from './stock/count-provider';
import { usePathname } from 'next/navigation';
import {
  ChartNoAxesCombined,
  FileText,
  LayoutGrid,
  ListTodo,
  Plus,
  Settings2,
  Boxes,
  ClipboardList,
  MoreHorizontal,
  Wrench,
} from 'lucide-react';
import type { Role } from '@/generated/prisma/client';
import { isRequesterRole } from '@/lib/requester';
import { organizationLabels as labels } from '@/lib/organization-labels';

type Item = {
  href: string;
  label: string;
  icon: typeof LayoutGrid;
  exact?: boolean;
  quick?: boolean;
  activePrefix?: string;
  inactivePath?: string;
  mobileLabel?: string;
};

function current(pathname: string, item: Item) {
  if (pathname === item.inactivePath) return false;
  if (item.exact) return pathname === item.href;
  return pathname.startsWith(item.activePrefix || item.href);
}

export function AppNavigation({
  role,
  lowStock = 0,
  showWorkOrders = false,
}: {
  role: Role;
  lowStock?: number;
  showWorkOrders?: boolean;
}) {
  const pathname = usePathname();
  const stockCount = useStockCount(lowStock);
  const tech = role === 'TI' || role === 'ADMIN';
  const items = navigationItems(role, showWorkOrders).filter((item) => !item.quick);
  return (
    <>
      <nav className="desktop-nav" aria-label="Navegação principal">
        {items.map((item) => {
          const Icon = item.icon;
          const active = current(pathname, item);
          return (
            <Link
              href={item.href}
              key={item.href}
              className={
                item.quick
                  ? `quick-sidebar${active ? ' active' : ''}`
                  : active
                    ? 'active'
                    : undefined
              }
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={20} aria-hidden="true" />
              {item.label}
              {item.href === '/estoque' && stockCount > 0 && (
                <span className="nav-badge" aria-label={`${stockCount} materiais acabando`}>
                  {stockCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      {tech && (
        <Link
          href="/atendimento-rapido"
          className={`quick-sidebar${pathname === '/atendimento-rapido' ? ' active' : ''}`}
          aria-current={pathname === '/atendimento-rapido' ? 'page' : undefined}
        >
          <Plus size={20} aria-hidden="true" /> <span>Atendimento rápido</span>
        </Link>
      )}
      {(role === 'ADMIN' || role === 'GESTOR') && (
        <Link
          href="/chamados/novo"
          className={`quick-sidebar${pathname === '/chamados/novo' ? ' active' : ''}`}
          aria-current={pathname === '/chamados/novo' ? 'page' : undefined}
        >
          <Plus size={20} aria-hidden="true" /> <span>Abrir chamado</span>
        </Link>
      )}
    </>
  );
}

function navigationItems(role: Role, showWorkOrders: boolean): Item[] {
  return [
    ...(role === 'GESTOR'
      ? []
      : [{ href: '/', label: 'Visão geral', icon: LayoutGrid, exact: true }]),
    {
      href: '/chamados',
      label: isRequesterRole(role) ? 'Meus chamados' : 'Chamados',
      icon: ListTodo,
      inactivePath: role === 'GESTOR' || role === 'ADMIN' ? '/chamados/novo' : undefined,
    },
    ...(role === 'GESTOR'
      ? [
          {
            href: '/chamados/novo',
            label: 'Abrir chamado',
            mobileLabel: '+ Abrir',
            icon: Plus,
            quick: true,
            exact: true,
          },
        ]
      : []),
    ...(['TI', 'ADMIN', 'GESTOR'].includes(role)
      ? [{ href: '/estoque', label: 'Estoque', icon: Boxes }]
      : []),
    ...(['TI', 'ADMIN'].includes(role)
      ? [{ href: '/pedidos', label: 'Pedidos', icon: ClipboardList }]
      : []),
    ...(role === 'ADMIN' || (role !== 'GESTOR' && showWorkOrders)
      ? [{ href: '/os', label: 'OS', icon: Wrench }]
      : []),
    ...(role === 'ADMIN'
      ? [
          {
            href: '/admin/usuarios',
            label: 'Administração',
            mobileLabel: 'Admin',
            icon: Settings2,
            activePrefix: '/admin',
          },
        ]
      : []),
    ...(['GESTOR', 'ADMIN'].includes(role)
      ? [
          {
            href: '/gestor',
            label: 'Indicadores',
            icon: ChartNoAxesCombined,
            inactivePath: '/gestor/relatorios',
          },
          {
            href: '/gestor/relatorios',
            label: 'Relatórios',
            icon: FileText,
          },
        ]
      : []),
  ];
}

export function MobileNavigation({
  role,
  lowStock = 0,
  showWorkOrders = false,
}: {
  role: Role;
  lowStock?: number;
  showWorkOrders?: boolean;
}) {
  const pathname = usePathname();
  const stockCount = useStockCount(lowStock);
  const tech = role === 'TI' || role === 'ADMIN';
  const mobileItems: Item[] = [
    ...navigationItems(role, showWorkOrders),
    ...(tech ? [{ href: '/atendimento-rapido', label: '+ Rápido', icon: Plus, quick: true }] : []),
  ];
  if (tech) {
    const quick = mobileItems.pop()!;
    mobileItems.splice(Math.min(2, mobileItems.length), 0, quick);
  }
  const [moreOpen, setMoreOpen] = useState(false);
  // A barra mostra no máximo seis atalhos; o restante vai para "Mais".
  const MAX_BAR = 6;
  const overflow = mobileItems.length > MAX_BAR;
  const barItems = overflow ? mobileItems.slice(0, MAX_BAR - 1) : mobileItems;
  const groupedItems = overflow ? mobileItems.slice(MAX_BAR - 1) : [];
  const groupActive = groupedItems.some((item) => current(pathname, item));
  return (
    <>
      <nav className="mobile-nav" aria-label="Navegação principal">
        {barItems.map((item) => {
          const active = current(pathname, item);
          const Icon = item.icon;
          return (
            <Link
              href={item.href}
              key={item.href}
              className={`${item.quick ? 'quick' : ''}${active ? ' active' : ''}`}
              aria-current={active ? 'page' : undefined}
              aria-label={
                item.mobileLabel ? (item.quick ? '+ Abrir chamado' : item.label) : undefined
              }
            >
              <Icon size={item.quick ? 28 : 22} aria-hidden="true" />
              <span>{item.mobileLabel || item.label}</span>
              {item.href === '/estoque' && stockCount > 0 && (
                <span className="nav-badge" aria-label={`${stockCount} materiais acabando`}>
                  {stockCount}
                </span>
              )}
            </Link>
          );
        })}
        {overflow && (
          <button
            type="button"
            className={groupActive ? 'active' : undefined}
            aria-expanded={moreOpen}
            aria-controls="mobile-more-menu"
            onClick={() => setMoreOpen((open) => !open)}
          >
            <MoreHorizontal size={22} aria-hidden="true" />
            <span>Mais</span>
          </button>
        )}
      </nav>
      {overflow && moreOpen && (
        <nav id="mobile-more-menu" className="mobile-more-menu" aria-label="Mais opções">
          {groupedItems.map((item) => {
            const active = current(pathname, item);
            const Icon = item.icon;
            return (
              <Link
                href={item.href}
                key={item.href}
                aria-current={active ? 'page' : undefined}
                onClick={() => setMoreOpen(false)}
              >
                <Icon size={22} aria-hidden="true" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}

export function AdminNavigation({ showVehicles = false }: { showVehicles?: boolean }) {
  const pathname = usePathname();
  const items = [
    ['/admin/usuarios', 'Usuários'],
    ['/admin/filiais', labels.companies],
    ['/admin/unidades', labels.units],
    ['/admin/categorias', 'Categorias'],
    ...(showVehicles ? [['/admin/veiculos', 'Veículos']] : []),
    ['/admin/chaves-api', 'Chaves de API'],
  ];
  return (
    <nav className="admin-section-nav" aria-label="Cadastros da administração">
      {items.map(([href, label]) => {
        const active = pathname.startsWith(href);
        return (
          <Link
            href={href}
            key={href}
            className={active ? 'active' : undefined}
            aria-current={active ? 'page' : undefined}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
