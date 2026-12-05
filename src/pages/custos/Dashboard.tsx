import { Link } from 'react-router-dom';
import { BarrasHorizontais } from '../../components/charts';
import { Kpi } from '../../components/ui';
import { formatBRL, formatCompetencia, formatInt, formatNumberBR } from '../../../shared/format';
import { useCustos, type CompetenciaResp } from './CustosLayout';

/** Eixo monetário compacto: R$ 0, R$ 20 mil, R$ 1,2 mi. */
export function brlCompacto(n: number) {
  if (n >= 1_000_000) return `R$ ${formatNumberBR(n / 1_000_000, n % 1_000_000 === 0 ? 0 : 1)} mi`;
  if (n >= 1_000) return `R$ ${formatNumberBR(n / 1_000, n % 1_000 === 0 ? 0 : 1)} mil`;
  return `R$ ${formatNumberBR(n, 0)}`;
}

export function AvisoPremissas({ dados }: { dados: CompetenciaResp }) {
  if (dados.premissasConferidas) return null;
  return (
    <div className="notice warn">
      <div className="grow">
        <strong>Premissas a conferir</strong>
        Origem: {dados.premissasOrigem}. Os percentuais de encargos e provisões afetam todos os custos desta competência.
      </div>
      <Link className="btn btn-sm" to={`/custos/premissas?competencia=${dados.competencia}`}>
        Conferir premissas
      </Link>
    </div>
  );
}

export function SemLancamentos({ competencia }: { competencia: string }) {
  return (
    <div className="card empty">
      <img src="/brand/marca-n.png" alt="" />
      <h2>{formatCompetencia(competencia)} ainda não tem lançamentos</h2>
      <p>Cadastre a primeira pessoa desta competência ou importe a planilha com a folha do mês.</p>
      <div className="actions">
        <Link className="btn btn-primary" to={`/custos/colaboradores/novo?competencia=${competencia}`}>
          Cadastrar lançamento
        </Link>
        <Link className="btn" to="/importar">
          Importar planilha
        </Link>
      </div>
    </div>
  );
}

export function CustosDashboard() {
  const { dados, competencia } = useCustos();
  if (dados.lancamentos.length === 0)
    return (
      <>
        <AvisoPremissas dados={dados} />
        <SemLancamentos competencia={competencia} />
      </>
    );
  const d = dados.dashboard;
  const porCusto = [...dados.setores].sort((a, b) => Number(b.custoTotal) - Number(a.custoTotal));
  return (
    <>
      <AvisoPremissas dados={dados} />
      <p className="muted small" style={{ marginTop: 0 }}>
        Competência <strong>{formatCompetencia(competencia)}</strong>
      </p>
      <section className="kpis" aria-label="Indicadores">
        <Kpi label="Colaboradores" value={formatInt(d.colaboradores)} />
        <Kpi label="Custo total do mês" value={formatBRL(d.custoTotal)} tone="gold" />
        <Kpi label="Custo médio por colaborador" value={formatBRL(d.custoMedio)} />
        <Kpi label="Total de benefícios" value={formatBRL(d.totalBeneficios)} />
      </section>
      <div className="grid-2">
        <section className="card">
          <h2>Custo total por setor (R$)</h2>
          <p className="card-sub">Do maior para o menor custo em {formatCompetencia(competencia)}.</p>
          <BarrasHorizontais
            descricao={`Custo total por setor em ${formatCompetencia(competencia)}`}
            series={[{ chave: 'c', rotulo: 'Custo total', cor: 'var(--series-1)' }]}
            linhas={porCusto.map((s) => ({ rotulo: s.setor, valores: { c: Number(s.custoTotal) } }))}
            formatar={(n) => formatBRL(n)}
            formatarEixo={brlCompacto}
          />
        </section>
        <section className="card">
          <h2>Composição do custo por setor</h2>
          <p className="card-sub">Proventos, encargos e provisões e benefícios de cada setor.</p>
          <BarrasHorizontais
            descricao={`Composição do custo por setor em ${formatCompetencia(competencia)}`}
            series={[
              { chave: 'p', rotulo: 'Proventos', cor: 'var(--series-1)' },
              { chave: 'e', rotulo: 'Encargos e provisões', cor: 'var(--series-2)' },
              { chave: 'b', rotulo: 'Benefícios', cor: 'var(--series-3)' },
            ]}
            linhas={porCusto.map((s) => ({ rotulo: s.setor, valores: { p: Number(s.totalProventos), e: Number(s.encargosProvisoes), b: Number(s.totalBeneficios) } }))}
            formatar={(n) => formatBRL(n)}
            formatarEixo={brlCompacto}
            rotuloTotal="Custo total"
          />
        </section>
      </div>
      <section className={`notice ${dados.conferencia.ok ? 'ok' : 'danger'}`} style={{ marginTop: 18 }}>
        <div>
          <strong>Conferência: soma dos setores = soma dos custos individuais? {dados.conferencia.ok ? 'OK' : 'DIVERGENTE'}</strong>
          Soma dos setores {formatBRL(dados.conferencia.somaSetores)} · soma dos {d.colaboradores} lançamentos individuais {formatBRL(dados.conferencia.somaIndividuais)}.
        </div>
      </section>
    </>
  );
}
