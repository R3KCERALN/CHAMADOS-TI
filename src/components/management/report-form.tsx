import { periodLabels } from '@/lib/period';
import { reportCatalog } from '@/lib/report-blocks';

// Formulário sem JavaScript: GET para /gestor/relatorios/pdf. Caixas repetidas usam o mesmo nome.
export function ReportForm({ teams }: { teams: { id: string; name: string }[] }) {
  return (
    <form method="get" action="/gestor/relatorios/pdf" className="report-form">
      <fieldset className="report-section">
        <legend>Período</legend>
        <div className="report-options">
          {Object.entries(periodLabels).map(([key, label]) => (
            <label key={key} className="report-option">
              <input type="radio" name="periodo" value={key} defaultChecked={key === '30dias'} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div className="report-dates">
          <label className="field">
            <span>Início (personalizado)</span>
            <input type="date" name="inicio" />
          </label>
          <label className="field">
            <span>Fim (personalizado)</span>
            <input type="date" name="fim" />
          </label>
        </div>
      </fieldset>

      <fieldset className="report-section">
        <legend>Equipe</legend>
        <label className="field">
          <span>Equipe atual do chamado</span>
          <select name="equipe" defaultValue="">
            <option value="">Todas as equipes</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      {reportCatalog.map((group) => (
        <fieldset key={group.key} className="report-section">
          <legend>{group.label}</legend>
          {group.blocks.map((block) => (
            <div key={block.key} className="report-block">
              <label className="report-option report-option-main">
                <input
                  type="checkbox"
                  name="bloco"
                  value={block.key}
                  defaultChecked={block.key === 'resumo'}
                />
                <span>
                  <strong>{block.label}</strong>
                  <small>{block.hint}</small>
                </span>
              </label>
              {block.options?.length ? (
                <div className="report-suboptions">
                  {block.options.map((option) => (
                    <label key={option.key} className="report-option">
                      <input type="checkbox" name="opcao" value={option.key} />
                      <span>{option.label}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </fieldset>
      ))}

      <p className="field-hint">Marque pelo menos um bloco. Sem marcar, o PDF não é gerado.</p>
      <button className="button primary" type="submit">
        Gerar PDF
      </button>
    </form>
  );
}
