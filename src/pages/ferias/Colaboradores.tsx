import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api, useApi, withQuery } from '../../api';
import { AprovacaoTag, DateInput, ErrorNotice, Field, LegendaTipos, Loading, Modal, StatusBadge, normalizarBusca, useSort } from '../../components/ui';
import { formatDateBR } from '../../../shared/format';
import { STATUS, type ColaboradorCalculado, type FeriasParametros, type LancamentoCalculado } from '../../../shared/ferias/engine';
import { EmptyFerias } from './Painel';
import { useFerias } from './FeriasLayout';

interface Resp {
  referencia: { data: string; origem: string };
  parametros: FeriasParametros;
  departamentos: string[];
  colaboradores: ColaboradorCalculado[];
}

export function FeriasColaboradores() {
  const { ref, versao, alterado } = useFerias();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi<Resp>(withQuery('/api/ferias/colaboradores', { ref, v: versao }));
  const [busca, setBusca] = useState('');
  const depto = params.get('departamento') ?? '';
  const status = params.get('status') ?? '';
  const [editando, setEditando] = useState<ColaboradorCalculado | 'novo' | null>(null);

  useEffect(() => {
    if (params.get('novo') === '1') {
      setEditando('novo');
      const p = new URLSearchParams(params);
      p.delete('novo');
      setParams(p, { replace: true });
    }
  }, [params, setParams]);

  const setFiltro = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const filtrados = useMemo(() => {
    const q = normalizarBusca(busca);
    return (data?.colaboradores ?? []).filter(
      (c) => (!q || normalizarBusca(`${c.codigo} ${c.nome}`).includes(q)) && (!depto || c.departamento === depto) && (!status || c.status === status),
    );
  }, [data, busca, depto, status]);

  const { sorted, th } = useSort(filtrados, { chave: 'codigo' }, {
    codigo: (c) => c.codigo,
    nome: (c) => c.nome,
    departamento: (c) => c.departamento,
    cargo: (c) => c.cargo,
    admissao: (c) => c.dataAdmissao,
    inicio: (c) => c.inicioPeriodo,
    limite: (c) => c.limiteGozo,
    gozados: (c) => c.diasGozados,
    agendados: (c) => c.diasAgendados,
    saldo: (c) => c.saldoAProgramar,
    dias: (c) => c.diasAteLimite,
    status: (c) => STATUS.indexOf(c.status),
  });

  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data) return loading ? <Loading /> : null;
  const salvo = () => {
    setEditando(null);
    alterado();
    void reload();
  };
  if (data.colaboradores.length === 0 && editando === null) return <EmptyFerias />;

  return (
    <>
      <div className="toolbar">
        <Field label="Buscar por nome ou ID" className="grow">
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Ex.: Ana ou C001" />
        </Field>
        <Field label="Departamento">
          <select value={depto} onChange={(e) => setFiltro('departamento', e.target.value)}>
            <option value="">Todos</option>
            {data.departamentos.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setFiltro('status', e.target.value)}>
            <option value="">Todos</option>
            {STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <button className="btn btn-primary" onClick={() => setEditando('novo')}>
          + Novo colaborador
        </button>
      </div>
      <div className="card-head" style={{ marginBottom: 10 }}>
        <LegendaTipos />
        <span className="muted small">
          {sorted.length} de {data.colaboradores.length} colaboradores · referência {formatDateBR(data.referencia.data)}
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {th('codigo', 'ID', { className: 'th-input sticky-col' })}
              {th('nome', 'Nome', { className: 'th-input' })}
              {th('departamento', 'Departamento', { className: 'th-input' })}
              {th('cargo', 'Cargo', { className: 'th-input' })}
              {th('admissao', 'Admissão', { className: 'th-input num' })}
              {th('inicio', 'Início do período concessivo', { className: 'th-calc num' })}
              {th('limite', 'Limite para gozo', { className: 'th-calc num' })}
              <th className="th-calc num">Direito</th>
              {th('gozados', 'Gozados', { className: 'th-calc num' })}
              {th('agendados', 'Agendados', { className: 'th-calc num' })}
              {th('saldo', 'Saldo a programar', { className: 'th-calc num' })}
              {th('dias', 'Dias até o limite', { className: 'th-calc num' })}
              {th('status', 'Status', { className: 'th-calc' })}
              <th className="th-calc">Em férias na referência</th>
              <th>
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr className="empty-row">
                <td colSpan={15}>Nenhum colaborador com esses filtros.</td>
              </tr>
            )}
            {sorted.map((c) => (
              <tr key={c.id}>
                <td className="sticky-col">{c.codigo}</td>
                <td>{c.nome}</td>
                <td>{c.departamento}</td>
                <td>{c.cargo}</td>
                <td className="num">{formatDateBR(c.dataAdmissao)}</td>
                <td className="calc num">{c.inicioPeriodo ? formatDateBR(c.inicioPeriodo) : '—'}</td>
                <td className="calc num">{c.limiteGozo ? formatDateBR(c.limiteGozo) : '—'}</td>
                <td className="calc num">{c.diasDireito ?? '—'}</td>
                <td className="calc num">{c.diasGozados}</td>
                <td className="calc num">{c.diasAgendados}</td>
                <td className="calc num">{c.saldoAProgramar ?? '—'}</td>
                <td className="calc num">{c.diasAteLimite ?? '—'}</td>
                <td className="calc">
                  <StatusBadge status={c.status} />
                </td>
                <td className="calc">{c.emFeriasNaReferencia ? 'Sim' : '—'}</td>
                <td className="actions-cell">
                  <button className="btn btn-sm" onClick={() => setEditando(c)}>
                    Abrir
                  </button>{' '}
                  <button className="btn btn-sm" onClick={() => navigate(withQuery('/ferias/lancamentos', { novo: 1, colaborador: c.id, ref }))}>
                    Lançar férias
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal titulo={editando === 'novo' ? 'Novo colaborador' : editando ? `${editando.codigo} · ${editando.nome}` : ''} aberto={editando !== null} onFechar={() => setEditando(null)} largura={860}>
        {editando !== null && <ColaboradorForm colaborador={editando === 'novo' ? null : editando} departamentos={data.departamentos} refConsulta={ref} onSalvo={salvo} onCancelar={() => setEditando(null)} />}
      </Modal>
    </>
  );
}

function ColaboradorForm({
  colaborador,
  departamentos,
  refConsulta,
  onSalvo,
  onCancelar,
}: {
  colaborador: ColaboradorCalculado | null;
  departamentos: string[];
  refConsulta: string;
  onSalvo: () => void;
  onCancelar: () => void;
}) {
  const [f, setF] = useState({
    codigo: colaborador?.codigo ?? '',
    nome: colaborador?.nome ?? '',
    departamento: colaborador?.departamento ?? '',
    cargo: colaborador?.cargo ?? '',
    dataAdmissao: colaborador?.dataAdmissao ?? '',
  });
  const [erro, setErro] = useState<ApiError | null>(null);
  const [salvando, setSalvando] = useState(false);
  const detalhe = useApi<{ referencia: { data: string }; colaborador: ColaboradorCalculado; lancamentos: LancamentoCalculado[] }>(
    colaborador ? withQuery(`/api/ferias/colaboradores/${colaborador.id}`, { ref: refConsulta }) : null,
  );

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      const body = { ...f, dataAdmissao: f.dataAdmissao.startsWith('invalida:') ? 'invalida' : f.dataAdmissao };
      if (colaborador) await api(`/api/ferias/colaboradores/${colaborador.id}`, { method: 'PUT', body });
      else await api('/api/ferias/colaboradores', { body });
      onSalvo();
    } catch (err) {
      setErro(err as ApiError);
    } finally {
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!colaborador) return;
    if (!window.confirm(`Excluir ${colaborador.nome} e todos os lançamentos de férias dessa pessoa? Essa ação não pode ser desfeita.`)) return;
    try {
      await api(`/api/ferias/colaboradores/${colaborador.id}`, { method: 'DELETE' });
      onSalvo();
    } catch (err) {
      setErro(err as ApiError);
    }
  }

  const c = detalhe.data?.colaborador;
  const classes: Record<string, string> = { gozado: 'st-quitado', agendado: 'st-programado', 'fora do período': 'st-pendente', reprovada: 'st-critico' };
  return (
    <form onSubmit={salvar} noValidate>
      <fieldset className="form-section">
        <legend>
          Dados informados <span className="tag-input">Editável</span>
        </legend>
        <div className="form-grid">
          <Field label="ID" erro={erro?.campo('codigo')} editavel hint="Identificador usado na planilha (ex.: C016)">
            <input value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value })} autoFocus={!colaborador} />
          </Field>
          <Field label="Nome" erro={erro?.campo('nome')} editavel>
            <input value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
          </Field>
          <Field label="Departamento" erro={erro?.campo('departamento')} editavel hint="Escolha da lista ou digite um novo">
            <input list="lista-deptos" value={f.departamento} onChange={(e) => setF({ ...f, departamento: e.target.value })} />
          </Field>
          <Field label="Cargo" editavel>
            <input value={f.cargo} onChange={(e) => setF({ ...f, cargo: e.target.value })} />
          </Field>
          <Field label="Data de admissão" erro={erro?.campo('dataAdmissao')} editavel>
            <DateInput value={f.dataAdmissao} onChange={(v) => setF({ ...f, dataAdmissao: v })} />
          </Field>
        </div>
        <datalist id="lista-deptos">
          {departamentos.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </fieldset>

      {colaborador && (
        <fieldset className="form-section">
          <legend>
            Resultados automáticos {c && <>na referência {formatDateBR(detalhe.data!.referencia.data)}</>} <span className="tag-auto">Calculado</span>
          </legend>
          {!c ? (
            <Loading />
          ) : (
            <>
              <div className="tiles">
                <div className="tile">
                  <div className="tile-label">Início do período concessivo</div>
                  <div className="tile-value">{c.inicioPeriodo ? formatDateBR(c.inicioPeriodo) : 'Em aquisição'}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Limite para gozo</div>
                  <div className="tile-value">{c.limiteGozo ? formatDateBR(c.limiteGozo) : '—'}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Dias de direito</div>
                  <div className="tile-value">{c.diasDireito ?? '—'}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Gozados</div>
                  <div className="tile-value">{c.diasGozados}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Agendados</div>
                  <div className="tile-value">{c.diasAgendados}</div>
                </div>
                <div className="tile destaque">
                  <div className="tile-label">Saldo a programar</div>
                  <div className="tile-value">{c.saldoAProgramar ?? '—'}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Dias até o limite</div>
                  <div className="tile-value">{c.diasAteLimite ?? '—'}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Status</div>
                  <div className="tile-value">
                    <StatusBadge status={c.status} />
                  </div>
                </div>
              </div>
              <h3 style={{ fontSize: 14, margin: '16px 0 8px', color: 'var(--green)' }}>Como o saldo foi composto</h3>
              {detalhe.data!.lancamentos.length === 0 ? (
                <p className="muted small">Nenhum lançamento de férias.</p>
              ) : (
                <div className="table-wrap flat">
                  <table className="table">
                    <thead>
                      <tr>
                        <th className="th-input num">Início</th>
                        <th className="th-input num">Fim</th>
                        <th className="th-input">Aprovação</th>
                        <th className="th-calc num">Dias</th>
                        <th className="th-calc">Situação</th>
                        <th className="th-calc">Entra no saldo como</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detalhe.data!.lancamentos.map((l) => {
                        const comp = c.composicao.find((x) => x.lancamentoId === l.id);
                        return (
                          <tr key={l.id}>
                            <td className="num">{formatDateBR(l.dataInicio)}</td>
                            <td className="num">{formatDateBR(l.dataFim)}</td>
                            <td>
                              <AprovacaoTag aprovacao={l.aprovacao} />
                            </td>
                            <td className="calc num">{l.dias}</td>
                            <td className="calc">
                              <StatusBadge status={l.situacao} />
                            </td>
                            <td className="calc">{comp && <span className={`badge no-dot ${classes[comp.classificacao]}`}>{comp.classificacao}</span>}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="muted small">
                Regra da planilha: lançamentos com início dentro do período concessivo; término até a referência conta inteiro como gozado, término posterior conta inteiro como agendado. Reprovada fica fora.
              </p>
            </>
          )}
        </fieldset>
      )}

      {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
      <div className="actions">
        {colaborador && (
          <button type="button" className="btn btn-danger left" onClick={() => void excluir()}>
            Excluir
          </button>
        )}
        {colaborador && (
          <Link className="btn" to={withQuery('/ferias/lancamentos', { novo: 1, colaborador: colaborador.id, ref: refConsulta })}>
            Lançar férias
          </Link>
        )}
        <button type="button" className="btn" onClick={onCancelar}>
          Cancelar
        </button>
        <button className="btn btn-primary" disabled={salvando}>
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
      </div>
    </form>
  );
}
