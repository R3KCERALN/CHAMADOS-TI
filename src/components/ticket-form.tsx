'use client';
import { useState } from 'react';
import { ActionForm, FieldError, Submit } from './form';
import { VehicleField, type VehicleChoice } from './vehicle-field';
import { createTicketAction } from '@/app/actions';
import { impactLabels } from '@/lib/labels';
const teamHelp: Record<string, string> = {
  TI: 'Computador, sistema, internet, impressora',
  ELETRICA: 'Tomada, iluminação, disjuntor, fiação',
  FROTA: 'Carro, moto, caminhão: revisão, pneu, freio, pane',
  OBRAS: 'Reforma, pintura, alvenaria, vazamento, telhado',
};
export function TicketForm({
  children,
  quick = false,
  teams = [],
  vehicles = [],
  fixedTeamKey,
}: {
  children?: React.ReactNode;
  quick?: boolean;
  teams?: { id: string; key: string; name: string }[];
  vehicles?: VehicleChoice[];
  // Atendimento rápido de técnico: a equipe é a dele e não há escolha na tela.
  fixedTeamKey?: string;
}) {
  const [teamId, setTeamId] = useState('');
  const teamKey = fixedTeamKey ?? teams.find((t) => t.id === teamId)?.key;
  return (
    <ActionForm action={createTicketAction} className={`form-stack${quick ? ' quick-form' : ''}`}>
      {children}
      <div className="field">
        <label htmlFor="description">
          {quick ? 'O que está sendo atendido?' : 'O que aconteceu?'}
        </label>
        <textarea
          id="description"
          name="description"
          minLength={5}
          maxLength={5000}
          rows={quick ? 3 : 5}
          placeholder="Conte brevemente o que você precisa. Não é necessário usar termos técnicos."
          aria-describedby="description-hint description-error"
          required
        />
        <p id="description-hint" className="field-hint">
          Evite incluir senhas ou informações confidenciais.
        </p>
        <FieldError name="description" id="description-error" />
      </div>
      {!quick && (
        <fieldset>
          <legend>Para qual equipe é o chamado?</legend>
          <div className="impact-options">
            {teams.map((team) => (
              <label key={team.id} className="impact-option">
                <input
                  type="radio"
                  name="teamId"
                  value={team.id}
                  onChange={() => setTeamId(team.id)}
                  required
                />
                <span>
                  <strong>{team.name}</strong>
                  <small>{teamHelp[team.key]}</small>
                </span>
              </label>
            ))}
          </div>
          <FieldError name="teamId" />
        </fieldset>
      )}
      {quick && teams.length > 0 && (
        <div className="field">
          <label htmlFor="quick-team">Equipe do atendimento</label>
          <select
            id="quick-team"
            name="teamId"
            defaultValue=""
            onChange={(event) => setTeamId(event.target.value)}
            required
          >
            <option value="" disabled>
              Selecione a equipe
            </option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
          <FieldError name="teamId" />
        </div>
      )}
      {teamKey === 'FROTA' && <VehicleField vehicles={vehicles} />}
      {quick ? (
        <div className="field">
          <label htmlFor="quick-impact">Impacto do atendimento</label>
          <select id="quick-impact" name="impact" defaultValue="BAIXO" required>
            {Object.entries(impactLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <FieldError name="impact" />
        </div>
      ) : (
        <fieldset>
          <legend>Como isso afeta seu trabalho?</legend>
          <div className="impact-options">
            {Object.entries(impactLabels).map(([key, label]) => (
              <label key={key} className="impact-option">
                <input type="radio" name="impact" value={key} required />
                <span>
                  <strong>
                    {key === 'BLOQUEADO'
                      ? 'Estou bloqueado'
                      : key === 'PARCIAL'
                        ? 'Está atrapalhando'
                        : 'Posso continuar'}
                  </strong>
                  <small>{label}</small>
                </span>
              </label>
            ))}
          </div>
          <FieldError name="impact" />
        </fieldset>
      )}
      <div className="form-end">
        <p className="muted small">
          {quick
            ? 'Você será o responsável e o atendimento começa agora.'
            : 'A equipe escolhida receberá seu chamado. Você acompanha tudo por aqui.'}
        </p>
        <Submit className="button primary button-large">
          {quick ? 'Iniciar atendimento' : 'Enviar chamado'}
        </Submit>
      </div>
    </ActionForm>
  );
}
