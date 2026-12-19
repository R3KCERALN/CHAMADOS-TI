'use client';

import Link from 'next/link';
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

export function AppNavigation({ role, lowStock = 0 }: { role: Role; lowStock?: number }) {
  const pathname = usePathname();
  const stockCount = useStockCount(lowStock);
  const tech = role === 'TI' || role === 'ADMIN';
  const items = navigationItems(role).filter((item) => !item.quick);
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

function navigationItems(role: Role): Item[] {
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

export function MobileNavigation({ role, lowStock = 0 }: { role: Role; lowStock?: number }) {
  const pathname = usePathname();
  const stockCount = useStockCount(lowStock);
  const tech = role === 'TI' || role === 'ADMIN';
  const mobileItems: Item[] = [
    ...navigationItems(role),
    ...(tech ? [{ href: '/atendimento-rapido', label: '+ Rápido', icon: Plus, quick: true }] : []),
  ];
  if (tech) {
    const quick = mobileItems.pop()!;
    mobileItems.splice(Math.min(2, mobileItems.length), 0, quick);
  }
  return (
    <nav
      className={`mobile-nav${role === 'ADMIN' ? ' mobile-nav-overflow' : ''}`}
      aria-label="Navegação principal"
    >
      {/* ADMIN mantém os seis atalhos anteriores e acrescenta Pedidos. */}
      {mobileItems.slice(0, role === 'ADMIN' ? 7 : 6).map((item) => {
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
    </nav>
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
