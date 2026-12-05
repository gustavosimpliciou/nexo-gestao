import { Link } from 'react-router-dom';
import { useApi, withQuery } from '../../api';
import { BarrasHorizontais } from '../../components/charts';
import { ErrorNotice, Kpi, Loading, StatusBadge } from '../../components/ui';
import { formatDateBR, formatInt } from '../../../shared/format';
import type { FeriasResultado } from '../../../shared/ferias/engine';
import { descreverReferencia, rotuloHoje, useFerias } from './FeriasLayout';

type Resumo = Omit<FeriasResultado, 'colaboradores' | 'lancamentos' | 'referencia'> & {
  referencia: { data: string; origem: 'hoje' | 'fixa' | 'consulta'; hoje: string };
  totalLancamentos: number;
};

export function EmptyFerias() {
  return (
    <div className="card empty">
      <img src="/brand/marca-n.png" alt="" />
      <h2>Sua base de férias está vazia</h2>
      <p>Importe a planilha Controle_de_Ferias.xlsx ou cadastre as pessoas manualmente. Os dados fictícios do modelo só entram se você importar o exemplo.</p>
      <div className="actions">
        <Link className="btn btn-primary" to="/importar">
          Importar planilha
        </Link>
        <Link className="btn" to="/ferias/colaboradores?novo=1">
          Cadastrar manualmente
        </Link>
        <Link className="btn" to="/importar?exemplo=ferias">
          Importar exemplo fictício
        </Link>
      </div>
    </div>
  );
}

export function FeriasPainel() {
  const { ref, versao } = useFerias();
  const { data, error, loading, reload } = useApi<Resumo>(withQuery('/api/ferias/resumo', { ref, v: versao }));
  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data) return loading ? <Loading /> : null;
  if (data.kpis.colaboradores === 0) return <EmptyFerias />;
  const r = data.referencia;
  const k = data.kpis;
  return (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>
        Referência utilizada: <strong>{descreverReferencia(r.data, r.origem, r.hoje)}</strong>
      </p>
      <section className="kpis" aria-label="Indicadores">
        <Kpi label="Colaboradores" value={formatInt(k.colaboradores)} />
        <Kpi label={rotuloHoje(r.data, r.origem)} value={formatInt(k.deFerias)} note="Lançamentos em andamento" />
        <Kpi label="Férias agendadas" value={formatInt(k.agendadas)} note="Lançamentos com início futuro" />
        <Kpi label="Status crítico" value={formatInt(k.criticos)} tone="danger" note={`Limite em até ${data.parametros.limiteCritico} dias`} />
        <Kpi label="Status atenção" value={formatInt(k.atencao)} tone="warn" note={`Limite em até ${data.parametros.limiteAtencao} dias`} />
        <Kpi label="Saldo a programar (dias)" value={formatInt(k.saldoAProgramar)} tone="gold" />
      </section>

      <div className="grid-2">
        <section className="card">
          <h2>Resumo por departamento</h2>
          <p className="card-sub">Dias do período concessivo corrente de cada pessoa.</p>
          <div className="table-wrap flat">
            <table className="table">
              <thead>
                <tr>
                  <th>Departamento</th>
                  <th className="num">Colaboradores</th>
                  <th className="num">Dias gozados</th>
                  <th className="num">Dias agendados</th>
                  <th className="num">Saldo a programar</th>
                </tr>
              </thead>
              <tbody>
                {data.porDepartamento.map((d) => (
                  <tr key={d.departamento}>
                    <td>
                      <Link to={`/ferias/colaboradores?departamento=${encodeURIComponent(d.departamento)}${ref ? `&ref=${ref}` : ''}`}>{d.departamento}</Link>
                      {d.foraDaLista && <span className="muted small"> (fora da lista)</span>}
                    </td>
                    <td className="num">{d.colaboradores}</td>
                    <td className="num">{d.diasGozados}</td>
                    <td className="num">{d.diasAgendados}</td>
                    <td className="num">{d.saldoAProgramar}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td className="num">{data.totalDepartamentos.colaboradores}</td>
                  <td className="num">{data.totalDepartamentos.diasGozados}</td>
                  <td className="num">{data.totalDepartamentos.diasAgendados}</td>
                  <td className="num">{data.totalDepartamentos.saldoAProgramar}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <section className="card">
          <h2>Alertas de vencimento</h2>
          <p className="card-sub">Pessoas com saldo a programar e limite para gozo próximo, da mais urgente para a menos urgente.</p>
          {data.alertas.length === 0 ? (
            <p className="muted">Nenhum alerta na referência.</p>
          ) : (
            <div className="table-wrap flat">
              <table className="table">
                <thead>
                  <tr>
                    <th>Colaborador</th>
                    <th className="num">Saldo (dias)</th>
                    <th className="num">Limite para gozo</th>
                    <th className="num">Dias até o limite</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.alertas.map((a) => (
                    <tr key={a.colaboradorId}>
                      <td>
                        {a.nome}
                        <div className="muted small">
                          {a.codigo} · {a.departamento}
                        </div>
                      </td>
                      <td className="num">{a.saldoAProgramar}</td>
                      <td className="num">{formatDateBR(a.limiteGozo)}</td>
                      <td className="num">{a.diasAteLimite}</td>
                      <td>
                        <StatusBadge status={a.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <div className="grid-2" style={{ marginTop: 18 }}>
        <section className="card">
          <h2>Dias de férias por departamento</h2>
          <p className="card-sub">Gozados, agendados e saldo a programar no período concessivo corrente.</p>
          <BarrasHorizontais
            descricao="Dias de férias por departamento: gozados, agendados e saldo a programar"
            series={[
              { chave: 'g', rotulo: 'Dias gozados', cor: 'var(--series-1)' },
              { chave: 'a', rotulo: 'Dias agendados', cor: 'var(--series-2)' },
              { chave: 's', rotulo: 'Saldo a programar', cor: 'var(--series-3)' },
            ]}
            linhas={data.porDepartamento.map((d) => ({ rotulo: d.departamento, valores: { g: d.diasGozados, a: d.diasAgendados, s: d.saldoAProgramar } }))}
            formatar={(n) => `${formatInt(n)} dias`}
            formatarEixo={(n) => formatInt(n)}
          />
        </section>
        <section className="card">
          <h2>{rotuloHoje(r.data, r.origem)}</h2>
          <p className="card-sub">Lançamentos com situação “Em andamento” na referência.</p>
          {data.emFerias.length === 0 ? (
            <p className="muted">Ninguém de férias na referência.</p>
          ) : (
            <div className="table-wrap flat">
              <table className="table">
                <thead>
                  <tr>
                    <th>Colaborador</th>
                    <th>Departamento</th>
                    <th className="num">Início</th>
                    <th className="num">Fim</th>
                  </tr>
                </thead>
                <tbody>
                  {data.emFerias.map((e) => (
                    <tr key={e.lancamentoId}>
                      <td>
                        {e.nome} <span className="muted small">{e.codigo}</span>
                      </td>
                      <td>{e.departamento}</td>
                      <td className="num">{formatDateBR(e.dataInicio)}</td>
                      <td className="num">{formatDateBR(e.dataFim)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Para paridade com a planilha, os cartões “{rotuloHoje(r.data, r.origem)}” e “Férias agendadas” contam lançamentos pela situação calculada.
          </p>
        </section>
      </div>
    </>
  );
}
