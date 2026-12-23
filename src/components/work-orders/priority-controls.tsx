'use client';

import { useFormStatus } from 'react-dom';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { ActionForm } from '@/components/form';
import { workOrderPriorityAction } from '@/app/(private)/os/actions';

function MoveButton({ direction, disabled }: { direction: 'up' | 'down'; disabled: boolean }) {
  const { pending } = useFormStatus();
  const Icon = direction === 'up' ? ArrowUp : ArrowDown;
  return (
    <button type="submit" className="button secondary" disabled={disabled || pending}>
      <Icon size={18} aria-hidden="true" />
      {pending ? 'Aguarde…' : direction === 'up' ? 'Subir' : 'Descer'}
    </button>
  );
}
export function WorkOrderPriorityControls({
  id,
  position,
  total,
}: {
  id: string;
  position: number;
  total: number;
}) {
  return (
    <section className="panel padded">
      <h2>Prioridade na minha fila</h2>
      <p>
        Posição {position} de {total}
      </p>
      <div className="work-order-priority">
        {(['up', 'down'] as const).map((direction) => (
          <ActionForm key={direction} action={workOrderPriorityAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="direction" value={direction} />
            <MoveButton
              direction={direction}
              disabled={direction === 'up' ? position <= 1 : position >= total}
            />
          </ActionForm>
        ))}
      </div>
    </section>
  );
}
