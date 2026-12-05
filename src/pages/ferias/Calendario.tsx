import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi, withQuery } from '../../api';
import { ErrorNotice, Field, Loading, StatusBadge, normalizarBusca } from '../../components/ui';
import { MESES_ABREV, yearOf } from '../../../shared/dates';
import { STATUS, type CalendarioLinha, type StatusColaborador } from '../../../shared/ferias/engine';
import { EmptyFerias } from './Painel';
import { useFerias } from './FeriasLayout';

interface Resp {
  ano: number;
  linhas: (CalendarioLinha & { status: StatusColaborador })[];
  pessoasNoMes: number[];
  diasNoMesTotal: number[];
  total: number;
  departamentos: string[];
  referencia: { data: string };
}

const faixa = (n: number) => (n >= 25 ? 'cal-3' : n >= 15 ? 'cal-2' : n > 0 ? 'cal-1' : '');

export function FeriasCalendario() {
  const { ref, refEfetiva, versao } = useFerias();
  const [params, setParams] = useSearchParams();
  const ano = Number(params.get('ano')) || (refEfetiva ? yearOf(refEfetiva) : new Date().getFullYear());
  const { data, error, loading, reload } = useApi<Resp>(withQuery('/api/ferias/calendario', { ano, ref, v: versao }));
  const [busca, setBusca] = useState('');
  const [depto, setDepto] = useState('');
  const [status, setStatus] = useState('');
  const setAno = (a: number) => {
    const p = new URLSearchParams(params);
    p.set('ano', String(a));
    setParams(p, { replace: true });
  };

  const linhas = useMemo(() => {
    const q = normalizarBusca(busca);
    return (data?.linhas ?? []).filter((l) => (!q || normalizarBusca(`${l.codigo} ${l.nome}`).includes(q)) && (!depto || l.departamento === depto) && (!status || l.status === status));
  }, [data, busca, depto, status]);
  const pessoas = Array.from({ length: 12 }, (_, i) => linhas.filter((l) => l.meses[i] > 0).length);
  const dias = Array.from({ length: 12 }, (_, i) => linhas.reduce((s, l) => s + l.meses[i], 0));

  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data) return loading ? <Loading /> : null;
  if (data.linhas.length === 0) return <EmptyFerias />;
  const deptos = [...new Set([...data.departamentos, ...data.linhas.map((l) => l.departamento)])];

  return (
    <>
      <div className="toolbar">
        <div className="field">
          <span>Ano</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm" onClick={() => setAno(ano - 1)} aria-label="Ano anterior">
              ‹
            </button>
            <input className="input" type="number" value={ano} min={1950} max={2200} onChange={(e) => Number(e.target.value) >= 1950 && setAno(Number(e.target.value))} style={{ width: 96 }} aria-label="Ano do calendário" />
            <button className="btn btn-sm" onClick={() => setAno(ano + 1)} aria-label="Próximo ano">
              ›
            </button>
          </div>
        </div>
        <Field label="Buscar por nome ou ID" className="grow">
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </Field>
        <Field label="Departamento">
          <select value={depto} onChange={(e) => setDepto(e.target.value)}>
            <option value="">Todos</option>
            {deptos.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todos</option>
            {STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
      </div>
      <div className="card-head" style={{ marginBottom: 10 }}>
        <span className="small">
          Dias de férias de cada pessoa por mês de {data.ano}, pela interseção real de cada lançamento com o mês. Inclui Aprovada e Aguardando; exclui Reprovada.
        </span>
        <span className="legenda-tipos" aria-label="Legenda de cores">
          <span>
            <i className="cal-1" /> 1 a 14 dias
          </span>
          <span>
            <i className="cal-2" /> 15 a 24
          </span>
          <span>
            <i className="cal-3" /> 25 ou mais
          </span>
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th className="sticky-col">Colaborador</th>
              <th>Depto</th>
              <th>Status</th>
              {MESES_ABREV.map((m) => (
                <th key={m} className="cal-cell">
                  {m}
                </th>
              ))}
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && (
              <tr className="empty-row">
                <td colSpan={16}>Nenhum colaborador com esses filtros.</td>
              </tr>
            )}
            {linhas.map((l) => (
              <tr key={l.colaboradorId}>
                <td className="sticky-col">
                  {l.nome} <span className="muted small">{l.codigo}</span>
                </td>
                <td>{l.departamento}</td>
                <td>
                  <StatusBadge status={l.status} />
                </td>
                {l.meses.map((n, i) => (
                  <td key={i} className={`cal-cell ${faixa(n)}`} aria-label={`${MESES_ABREV[i]}: ${n} dias`}>
                    {n || ''}
                  </td>
                ))}
                <td className="num" style={{ fontWeight: 650 }}>
                  {l.total}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="sticky-col" colSpan={3}>
                Pessoas de férias no mês
              </td>
              {pessoas.map((n, i) => (
                <td key={i} className="cal-cell">
                  {n}
                </td>
              ))}
              <td />
            </tr>
            <tr>
              <td className="sticky-col" colSpan={3}>
                Dias no mês
              </td>
              {dias.map((n, i) => (
                <td key={i} className="cal-cell">
                  {n}
                </td>
              ))}
              <td className="num">{dias.reduce((a, b) => a + b, 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
