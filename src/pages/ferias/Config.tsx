import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, api, useApi } from '../../api';
import { DateInput, ErrorNotice, Field, Loading } from '../../components/ui';
import { formatDateBR } from '../../../shared/format';
import type { FeriasParametros } from '../../../shared/ferias/engine';
import { useFerias } from './FeriasLayout';

interface Resp {
  referenciaModo: 'hoje' | 'fixa';
  referenciaData: string | null;
  parametros: FeriasParametros;
  departamentos: string[];
  atualizadoEm: string | null;
  atualizadoPor: string | null;
  hoje: string;
  historico: { acao: string; entidade: string; detalhes: Record<string, unknown> | null; created_at: string; usuario: string | null }[];
}

export function dataHoraBR(sqlUtc: string) {
  const d = new Date(`${sqlUtc.replace(' ', 'T')}Z`);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function FeriasConfig() {
  const { versao, alterado } = useFerias();
  const { data, error, loading, reload } = useApi<Resp>(`/api/ferias/config?v=${versao}`);
  const [f, setF] = useState<{ referenciaModo: 'hoje' | 'fixa'; referenciaData: string; diasDireito: string; limiteAtencao: string; limiteCritico: string; departamentos: string[] } | null>(null);
  const [novoDepto, setNovoDepto] = useState('');
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ok, setOk] = useState(false);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (data)
      setF({
        referenciaModo: data.referenciaModo,
        referenciaData: data.referenciaData ?? '',
        diasDireito: String(data.parametros.diasDireito),
        limiteAtencao: String(data.parametros.limiteAtencao),
        limiteCritico: String(data.parametros.limiteCritico),
        departamentos: data.departamentos,
      });
  }, [data]);

  if (error) return <ErrorNotice error={error} onRetry={reload} />;
  if (!data || !f) return loading ? <Loading /> : null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!f) return;
    setSalvando(true);
    setErro(null);
    setOk(false);
    try {
      await api('/api/ferias/config', {
        method: 'PUT',
        body: {
          referenciaModo: f.referenciaModo,
          referenciaData: f.referenciaModo === 'fixa' ? f.referenciaData : null,
          diasDireito: Number(f.diasDireito),
          limiteAtencao: Number(f.limiteAtencao),
          limiteCritico: Number(f.limiteCritico),
          departamentos: f.departamentos,
        },
      });
      setOk(true);
      alterado();
    } catch (err) {
      setErro(err as ApiError);
    } finally {
      setSalvando(false);
    }
  }

  const criticoMaior = Number(f.limiteCritico) > Number(f.limiteAtencao);
  return (
    <form onSubmit={salvar} noValidate className="stack">
      <section className="card">
        <h2>Data de referência</h2>
        <p className="card-sub">Base para saldos, status, situação dos lançamentos e “de férias hoje”. A planilha usa =HOJE() (TODAY()).</p>
        <div className="radio-row">
          <label className="radio-pill">
            <input type="radio" name="refmodo" checked={f.referenciaModo === 'hoje'} onChange={() => setF({ ...f, referenciaModo: 'hoje' })} /> Dia atual — dinâmica ({formatDateBR(data.hoje)})
          </label>
          <label className="radio-pill">
            <input type="radio" name="refmodo" checked={f.referenciaModo === 'fixa'} onChange={() => setF({ ...f, referenciaModo: 'fixa' })} /> Data fixa
          </label>
        </div>
        {f.referenciaModo === 'fixa' && (
          <div style={{ maxWidth: 220, marginTop: 12 }}>
            <Field label="Data fixa de referência" erro={erro?.campo('referenciaData')} editavel>
              <DateInput value={f.referenciaData} onChange={(v) => setF({ ...f, referenciaData: v })} />
            </Field>
          </div>
        )}
        <p className="muted small" style={{ marginBottom: 0 }}>
          Para apenas consultar outra data sem mudar o padrão, use o campo “Data de referência” no topo do módulo.
        </p>
      </section>

      <section className="card">
        <h2>Parâmetros</h2>
        <p className="card-sub">Valores iniciais do modelo: 30 dias de direito, Atenção com até 90 dias para o limite e Crítico com até 30 dias. Alterar recalcula saldos, calendário, indicadores e alertas.</p>
        <div className="form-grid" style={{ maxWidth: 720 }}>
          <Field label="Dias de direito por período" erro={erro?.campo('diasDireito')} editavel>
            <input type="number" min={1} max={60} value={f.diasDireito} onChange={(e) => setF({ ...f, diasDireito: e.target.value })} />
          </Field>
          <Field label="Alerta Atenção (dias até o limite)" erro={erro?.campo('limiteAtencao')} editavel>
            <input type="number" min={0} value={f.limiteAtencao} onChange={(e) => setF({ ...f, limiteAtencao: e.target.value })} />
          </Field>
          <Field label="Alerta Crítico (dias até o limite)" erro={erro?.campo('limiteCritico') ?? (criticoMaior ? 'O limite crítico deve ser menor ou igual ao limite de atenção.' : undefined)} editavel>
            <input type="number" min={0} value={f.limiteCritico} onChange={(e) => setF({ ...f, limiteCritico: e.target.value })} />
          </Field>
        </div>
      </section>

      <section className="card">
        <h2>Departamentos</h2>
        <p className="card-sub">Lista usada no cadastro, nos filtros e no resumo do painel (na ordem abaixo). Departamentos em uso não podem ser removidos.</p>
        <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 12px', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {f.departamentos.map((d) => (
            <li key={d} className="radio-pill" style={{ cursor: 'default' }}>
              {d}
              <button type="button" className="icon-btn" aria-label={`Remover ${d}`} onClick={() => setF({ ...f, departamentos: f.departamentos.filter((x) => x !== d) })} style={{ padding: 0 }}>
                ×
              </button>
            </li>
          ))}
          {f.departamentos.length === 0 && <li className="muted small">Nenhum departamento cadastrado.</li>}
        </ul>
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <Field label="Novo departamento">
            <input value={novoDepto} onChange={(e) => setNovoDepto(e.target.value)} />
          </Field>
          <button
            type="button"
            className="btn"
            onClick={() => {
              const n = novoDepto.trim();
              if (n && !f.departamentos.includes(n)) setF({ ...f, departamentos: [...f.departamentos, n] });
              setNovoDepto('');
            }}
          >
            Adicionar
          </button>
        </div>
        {erro?.campo('departamentos') && <p className="form-error">{erro.campo('departamentos')}</p>}
      </section>

      {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
      {ok && (
        <div className="notice ok" role="status">
          Configuração salva. Saldos, calendário, indicadores e alertas foram recalculados.
        </div>
      )}
      <div className="actions" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-primary" disabled={salvando || criticoMaior}>
          {salvando ? 'Salvando…' : 'Salvar configuração'}
        </button>
        {data.atualizadoEm && data.atualizadoPor && (
          <span className="muted small" style={{ alignSelf: 'center' }}>
            Última alteração por {data.atualizadoPor} em {dataHoraBR(data.atualizadoEm)}
          </span>
        )}
      </div>

      <section className="card">
        <h2>Histórico de configuração e importações</h2>
        {data.historico.length === 0 ? (
          <p className="muted small">Sem registros.</p>
        ) : (
          <div className="table-wrap flat">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Usuário</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {data.historico.map((h, i) => (
                  <tr key={i}>
                    <td className="num" style={{ textAlign: 'left' }}>
                      {dataHoraBR(h.created_at)}
                    </td>
                    <td>{h.usuario ?? '—'}</td>
                    <td>
                      {h.entidade === 'arquivo' ? `Importação do arquivo ${(h.detalhes as { arquivo?: string })?.arquivo ?? ''}` : 'Alteração da configuração'}
                      {h.entidade === 'configuracao' && h.detalhes && <DiffConfig detalhes={h.detalhes} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </form>
  );
}

function DiffConfig({ detalhes }: { detalhes: Record<string, unknown> }) {
  const antes = (detalhes.antes ?? {}) as Record<string, unknown>;
  const depois = (detalhes.depois ?? {}) as Record<string, unknown>;
  const rot: Record<string, string> = { diasDireito: 'dias de direito', limiteAtencao: 'atenção', limiteCritico: 'crítico', referenciaModo: 'referência', referenciaData: 'data fixa' };
  const mudou = Object.keys(rot).filter((k) => String(antes[k] ?? '') !== String(depois[k] ?? ''));
  if (!mudou.length) return null;
  return <div className="muted small">{mudou.map((k) => `${rot[k]}: ${antes[k] ?? '—'} → ${depois[k] ?? '—'}`).join(' · ')}</div>;
}
