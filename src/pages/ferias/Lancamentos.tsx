import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApiError, api, useApi, withQuery } from '../../api';
import { AprovacaoTag, DateInput, ErrorNotice, Field, LegendaTipos, Loading, Modal, StatusBadge, normalizarBusca, useSort } from '../../components/ui';
import { formatDateBR } from '../../../shared/format';
import { isValidISODate } from '../../../shared/dates';
import { APROVACOES, SITUACOES, duracaoDias, situacaoLancamento, type Aprovacao, type LancamentoCalculado } from '../../../shared/ferias/engine';
import { EmptyFerias } from './Painel';
import { useFerias } from './FeriasLayout';

interface Resp {
  referencia: { data: string; origem: string };
  lancamentos: LancamentoCalculado[];
  colaboradores: { id: number; codigo: string; nome: string; departamento: string }[];
  departamentos: string[];
}

export function FeriasLancamentos() {
  const { ref, versao, alterado } = useFerias();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useApi<Resp>(withQuery('/api/ferias/lancamentos', { ref, v: versao }));
  const [busca, setBusca] = useState('');
  const [depto, setDepto] = useState('');
  const [situacao, setSituacao] = useState('');
  const [aprovacao, setAprovacao] = useState('');
  const [editando, setEditando] = useState<LancamentoCalculado | { novo: true; colaboradorId?: number } | null>(null);

  useEffect(() => {
    if (params.get('novo') === '1') {
      const colab = Number(params.get('colaborador'));
      setEditando({ novo: true, colaboradorId: Number.isInteger(colab) && colab > 0 ? colab : undefined });
      const p = new URLSearchParams(params);
      p.delete('novo');
      p.delete('colaborador');
      setParams(p, { replace: true });
    }
  }, [params, setParams]);

  const filtrados = useMemo(() => {
    const q = normalizarBusca(busca);
    return (data?.lancamentos ?? []).filter(
      (l) =>
        (!q || normalizarBusca(`${l.codigo} ${l.nome} ${l.observacoes}`).includes(q)) &&
        (!depto || l.departamento === depto) &&
        (!situacao || l.situacao === situacao) &&
        (!aprovacao || l.aprovacao === aprovacao),
    );
  }, [data, busca, depto, situacao, aprovacao]);

  const { sorted, th } = useSort(filtrados, { chave: 'inicio', dir: 'desc' }, {
    colaborador: (l) => l.nome,
    departamento: (l) => l.departamento,
    inicio: (l) => l.dataInicio,
    fim: (l) => l.dataFim,
    dias: (l) => l.dias,
    aprovacao: (l) => l.aprovacao,
    situacao: (l) => SITUACOES.indexOf(l.situacao),
  });

  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data) return loading ? <Loading /> : null;
  if (data.colaboradores.length === 0) return <EmptyFerias />;
  const salvo = () => {
    setEditando(null);
    alterado();
    void reload();
  };

  return (
    <>
      <div className="toolbar">
        <Field label="Buscar por nome, ID ou observação" className="grow">
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </Field>
        <Field label="Departamento">
          <select value={depto} onChange={(e) => setDepto(e.target.value)}>
            <option value="">Todos</option>
            {data.departamentos.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </Field>
        <Field label="Aprovação (informada)">
          <select value={aprovacao} onChange={(e) => setAprovacao(e.target.value)}>
            <option value="">Todas</option>
            {APROVACOES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Field label="Situação (calculada)">
          <select value={situacao} onChange={(e) => setSituacao(e.target.value)}>
            <option value="">Todas</option>
            {SITUACOES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <button className="btn btn-primary" onClick={() => setEditando({ novo: true })}>
          + Novo lançamento
        </button>
      </div>
      <div className="card-head" style={{ marginBottom: 10 }}>
        <LegendaTipos />
        <span className="muted small">
          {sorted.length} de {data.lancamentos.length} lançamentos · situação calculada em {formatDateBR(data.referencia.data)}
        </span>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {th('colaborador', 'Colaborador', { className: 'th-input' })}
              {th('departamento', 'Departamento', { className: 'th-calc' })}
              {th('inicio', 'Início', { className: 'th-input num' })}
              {th('fim', 'Fim', { className: 'th-input num' })}
              {th('dias', 'Dias', { className: 'th-calc num' })}
              {th('aprovacao', 'Aprovação', { className: 'th-input', title: 'Informada pelo usuário' })}
              {th('situacao', 'Situação', { className: 'th-calc', title: 'Calculada pelas datas e pela referência' })}
              <th className="th-input">Observações</th>
              <th>
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr className="empty-row">
                <td colSpan={9}>{data.lancamentos.length ? 'Nenhum lançamento com esses filtros.' : 'Nenhum lançamento de férias. Use “Novo lançamento”.'}</td>
              </tr>
            )}
            {sorted.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.nome} <span className="muted small">{l.codigo}</span>
                </td>
                <td className="calc">{l.departamento}</td>
                <td className="num">{formatDateBR(l.dataInicio)}</td>
                <td className="num">{formatDateBR(l.dataFim)}</td>
                <td className="calc num">{l.dias}</td>
                <td>
                  <AprovacaoTag aprovacao={l.aprovacao} />
                </td>
                <td className="calc">
                  <StatusBadge status={l.situacao} />
                </td>
                <td className="small" style={{ maxWidth: 260 }}>
                  {l.observacoes}
                </td>
                <td className="actions-cell">
                  <button className="btn btn-sm" onClick={() => setEditando(l)}>
                    Editar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Modal titulo={editando && 'novo' in editando ? 'Novo lançamento de férias' : 'Editar lançamento de férias'} aberto={editando !== null} onFechar={() => setEditando(null)}>
        {editando && (
          <LancamentoForm
            lancamento={'novo' in editando ? null : editando}
            colaboradorInicial={'novo' in editando ? editando.colaboradorId : undefined}
            colaboradores={data.colaboradores}
            referencia={data.referencia.data}
            onSalvo={salvo}
            onCancelar={() => setEditando(null)}
          />
        )}
      </Modal>
    </>
  );
}

function LancamentoForm({
  lancamento,
  colaboradorInicial,
  colaboradores,
  referencia,
  onSalvo,
  onCancelar,
}: {
  lancamento: LancamentoCalculado | null;
  colaboradorInicial?: number;
  colaboradores: Resp['colaboradores'];
  referencia: string;
  onSalvo: () => void;
  onCancelar: () => void;
}) {
  const [f, setF] = useState({
    colaboradorId: lancamento?.colaboradorId ?? colaboradorInicial ?? 0,
    dataInicio: lancamento?.dataInicio ?? '',
    dataFim: lancamento?.dataFim ?? '',
    aprovacao: (lancamento?.aprovacao ?? 'Aguardando') as Aprovacao,
    observacoes: lancamento?.observacoes ?? '',
  });
  const [erro, setErro] = useState<ApiError | null>(null);
  const [salvando, setSalvando] = useState(false);
  const ordenados = useMemo(() => [...colaboradores].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')), [colaboradores]);
  const datasOk = isValidISODate(f.dataInicio) && isValidISODate(f.dataFim) && f.dataFim >= f.dataInicio;
  // Prévia com as mesmas funções do servidor (shared/ferias/engine)
  const dias = datasOk ? duracaoDias(f.dataInicio, f.dataFim) : null;
  const sit = datasOk ? situacaoLancamento(f, referencia) : null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    const limpa = (v: string) => (v.startsWith('invalida:') ? 'invalida' : v);
    const body = { ...f, dataInicio: limpa(f.dataInicio), dataFim: limpa(f.dataFim) };
    try {
      if (lancamento) await api(`/api/ferias/lancamentos/${lancamento.id}`, { method: 'PUT', body });
      else await api('/api/ferias/lancamentos', { body });
      onSalvo();
    } catch (err) {
      setErro(err as ApiError);
    } finally {
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!lancamento || !window.confirm('Excluir este lançamento de férias? Essa ação não pode ser desfeita.')) return;
    try {
      await api(`/api/ferias/lancamentos/${lancamento.id}`, { method: 'DELETE' });
      onSalvo();
    } catch (err) {
      setErro(err as ApiError);
    }
  }

  return (
    <form onSubmit={salvar} noValidate>
      <fieldset className="form-section">
        <legend>
          Dados informados <span className="tag-input">Editável</span>
        </legend>
        <div className="form-grid">
          <Field label="Colaborador" erro={erro?.campo('colaboradorId')} editavel className="span-2">
            <select value={f.colaboradorId} onChange={(e) => setF({ ...f, colaboradorId: Number(e.target.value) })} autoFocus={!lancamento && !colaboradorInicial}>
              <option value={0}>Selecione…</option>
              {ordenados.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome} ({c.codigo}) — {c.departamento}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Data inicial" erro={erro?.campo('dataInicio')} editavel>
            <DateInput value={f.dataInicio} onChange={(v) => setF({ ...f, dataInicio: v })} />
          </Field>
          <Field label="Data final" erro={erro?.campo('dataFim') ?? (isValidISODate(f.dataInicio) && isValidISODate(f.dataFim) && f.dataFim < f.dataInicio ? 'A data final deve ser igual ou posterior à inicial.' : undefined)} editavel>
            <DateInput value={f.dataFim} onChange={(v) => setF({ ...f, dataFim: v })} />
          </Field>
        </div>
        <div style={{ marginTop: 14 }}>
          <span className="field" style={{ marginBottom: 6 }}>
            Aprovação
          </span>
          <div className="radio-row" role="radiogroup" aria-label="Aprovação">
            {APROVACOES.map((a) => (
              <label key={a} className="radio-pill">
                <input type="radio" name="aprovacao" checked={f.aprovacao === a} onChange={() => setF({ ...f, aprovacao: a })} /> {a}
              </label>
            ))}
          </div>
          {erro?.campo('aprovacao') && <span className="form-error">{erro.campo('aprovacao')}</span>}
          <p className="muted small" style={{ marginBottom: 0 }}>
            Aguardando já reserva os dias no saldo; Reprovada não consome saldo nem aparece no calendário.
          </p>
        </div>
        <Field label="Observações" className="" editavel>
          <textarea rows={2} maxLength={500} value={f.observacoes} onChange={(e) => setF({ ...f, observacoes: e.target.value })} style={{ marginTop: 10 }} />
        </Field>
      </fieldset>
      <fieldset className="form-section">
        <legend>
          Resultado automático <span className="tag-auto">Calculado</span>
        </legend>
        <div className="tiles">
          <div className="tile">
            <div className="tile-label">Duração (dias corridos)</div>
            <div className="tile-value">{dias ?? '—'}</div>
          </div>
          <div className="tile">
            <div className="tile-label">Situação em {formatDateBR(referencia)}</div>
            <div className="tile-value">{sit ? <StatusBadge status={sit} /> : '—'}</div>
          </div>
        </div>
      </fieldset>
      {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
      <div className="actions">
        {lancamento && (
          <button type="button" className="btn btn-danger left" onClick={() => void excluir()}>
            Excluir
          </button>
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
