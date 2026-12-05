import { formatBRL, formatCompetencia, formatPercent } from '../../../shared/format';
import type { LinhaSetor } from '../../../shared/custos/engine';
import { AvisoPremissas, SemLancamentos } from './Dashboard';
import { useCustos } from './CustosLayout';

function Linha({ s, total }: { s: LinhaSetor; total?: boolean }) {
  return (
    <tr>
      <td>{total ? 'Total' : s.setor}</td>
      <td className="num">{s.colaboradores}</td>
      <td className="num">{formatBRL(s.totalProventos)}</td>
      <td className="num">{formatBRL(s.encargosProvisoes)}</td>
      <td className="num">{formatBRL(s.totalBeneficios)}</td>
      <td className="num">{formatBRL(s.custoTotal)}</td>
      <td className="num">{formatPercent(s.participacao)}</td>
      <td className="num">{formatBRL(s.custoMedio)}</td>
      <td className="num">{formatBRL(s.beneficiosPorColaborador)}</td>
      <td className="num">{formatPercent(s.beneficiosPercentualCusto)}</td>
    </tr>
  );
}

export function CustosSetores() {
  const { dados, competencia } = useCustos();
  if (dados.lancamentos.length === 0)
    return (
      <>
        <AvisoPremissas dados={dados} />
        <SemLancamentos competencia={competencia} />
      </>
    );
  return (
    <>
      <AvisoPremissas dados={dados} />
      <section className="card">
        <h2>Resumo do custo de folha e benefícios por setor — {formatCompetencia(competencia)}</h2>
        <p className="card-sub">
          Soma automática dos lançamentos da competência. Setores gerados a partir dos registros, na ordem em que aparecem. Participação = custo do setor ÷ custo da empresa na mesma competência; médias
          calculadas a partir dos totais e da quantidade de pessoas (divisões por zero aparecem como zero, como na planilha).
        </p>
        <div className="table-wrap flat">
          <table className="table">
            <thead>
              <tr>
                <th>Setor</th>
                <th className="th-calc num">Colaboradores</th>
                <th className="th-calc num">Total de proventos</th>
                <th className="th-calc num">Encargos e provisões</th>
                <th className="th-calc num">Total de benefícios</th>
                <th className="th-calc num">Custo total</th>
                <th className="th-calc num">% do custo total</th>
                <th className="th-calc num">Custo médio por colaborador</th>
                <th className="th-calc num">Benefícios por colaborador</th>
                <th className="th-calc num">Benefícios % do custo</th>
              </tr>
            </thead>
            <tbody>
              {dados.setores.map((s) => (
                <Linha key={s.setor} s={s} />
              ))}
            </tbody>
            <tfoot>
              <Linha s={dados.total} total />
            </tfoot>
          </table>
        </div>
      </section>
      <section className={`notice ${dados.conferencia.ok ? 'ok' : 'danger'}`} style={{ marginTop: 18 }}>
        <div>
          <strong>Conferência: soma dos setores = total dos lançamentos individuais? {dados.conferencia.ok ? 'OK' : 'DIVERGENTE'}</strong>
          {formatBRL(dados.conferencia.somaSetores)} na soma dos setores e {formatBRL(dados.conferencia.somaIndividuais)} na soma dos custos individuais.
        </div>
      </section>
    </>
  );
}
