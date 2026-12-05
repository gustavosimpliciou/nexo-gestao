import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, useApi } from '../../api';
import { Field } from '../../components/ui';
import { formatCompetencia, formatRate, parsePercentBR } from '../../../shared/format';
import { isValidRate } from '../../../shared/decimal';
import { PREMISSAS_CAMPOS, type PremissaChave, type Premissas } from '../../../shared/custos/engine';
import { dataHoraBR } from '../ferias/Config';
import { useCustos } from './CustosLayout';

/** Texto de edição de uma taxa: frações ficam como fração; decimais viram percentual brasileiro. */
function paraTexto(rate: string) {
  if (rate.includes('/')) return rate;
  return formatRate(rate).replace(/\s.*$/, '');
}

interface Hist {
  acao: string;
  entidade: string;
  detalhes: { antes?: Premissas; depois?: Premissas; origem?: string; arquivo?: string; conferidas?: boolean; copiadaDe?: string | null } | null;
  created_at: string;
  usuario: string | null;
}

export function CustosPremissas() {
  const { dados, competencia, recarregar, competencias } = useCustos();
  const navigate = useNavigate();
  const historico = useApi<Hist[]>(`/api/custos/competencias/${competencia}/historico?v=${dados.premissasAtualizadasEm}`);
  const [texto, setTexto] = useState<Record<PremissaChave, string>>(() => Object.fromEntries(PREMISSAS_CAMPOS.map((p) => [p.chave, paraTexto(dados.premissas[p.chave])])) as never);
  const [conferidas, setConferidas] = useState(dados.premissasConferidas);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [ok, setOk] = useState(false);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    setTexto(Object.fromEntries(PREMISSAS_CAMPOS.map((p) => [p.chave, paraTexto(dados.premissas[p.chave])])) as never);
    setConferidas(dados.premissasConferidas);
  }, [dados.premissas, dados.premissasConferidas, competencia]);

  const lidas = Object.fromEntries(PREMISSAS_CAMPOS.map((p) => [p.chave, parsePercentBR(texto[p.chave])])) as Record<PremissaChave, string | null>;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErro(null);
    setOk(false);
    try {
      await api(`/api/custos/competencias/${competencia}/premissas`, { method: 'PUT', body: { ...Object.fromEntries(PREMISSAS_CAMPOS.map((p) => [p.chave, lidas[p.chave] ?? texto[p.chave]])), conferidas } });
      await recarregar();
      setOk(true);
    } catch (err) {
      setErro(err as ApiError);
    } finally {
      setSalvando(false);
    }
  }

  async function excluirCompetencia() {
    if (!window.confirm(`Excluir a competência ${formatCompetencia(competencia)} com todos os seus ${dados.lancamentos.length} lançamentos? Essa ação não pode ser desfeita.`)) return;
    try {
      await api(`/api/custos/competencias/${competencia}`, { method: 'DELETE' });
      const outra = competencias.find((c) => c.competencia !== competencia)?.competencia;
      navigate(outra ? `/custos?competencia=${outra}` : '/custos', { replace: true });
      window.location.reload();
    } catch (err) {
      setErro(err as ApiError);
    }
  }

  return (
    <form onSubmit={salvar} noValidate className="stack">
      <div className={`notice ${dados.premissasConferidas ? 'ok' : 'warn'}`}>
        <div>
          <strong>{dados.premissasConferidas ? 'Premissas conferidas' : 'Premissas a conferir'}</strong>
          Origem: {dados.premissasOrigem}. Última alteração {dados.premissasAtualizadasPor ? `por ${dados.premissasAtualizadasPor} ` : ''}em {dataHoraBR(dados.premissasAtualizadasEm)}.
          {!dados.premissasConferidas && ' Os percentuais do modelo são fictícios: confirme cada um com a contabilidade antes de usar os resultados.'}
        </div>
      </div>
      <section className="card">
        <h2>Premissas de {formatCompetencia(competencia)}</h2>
        <p className="card-sub">Parâmetros por empresa e competência. Alterar recalcula somente {formatCompetencia(competencia)}; as outras competências mantêm suas próprias premissas.</p>
        <div className="table-wrap flat">
          <table className="table">
            <thead>
              <tr>
                <th>Premissa</th>
                <th>Base de cálculo</th>
                <th className="th-input">Valor</th>
                <th className="th-calc">Interpretado como</th>
                <th>Observação do modelo</th>
              </tr>
            </thead>
            <tbody>
              {PREMISSAS_CAMPOS.map((p) => {
                const v = lidas[p.chave];
                const invalido = !v || !isValidRate(v);
                return (
                  <tr key={p.chave}>
                    <td>
                      <label htmlFor={`p-${p.chave}`}>{p.rotulo}</label>
                    </td>
                    <td className="small">{p.base}</td>
                    <td>
                      <div className={`field field-editavel ${erro?.campo(p.chave) || invalido ? 'has-error' : ''}`}>
                        <input id={`p-${p.chave}`} value={texto[p.chave]} onChange={(e) => setTexto({ ...texto, [p.chave]: e.target.value })} style={{ width: 130 }} aria-describedby={`h-${p.chave}`} />
                        {(erro?.campo(p.chave) || invalido) && (
                          <span className="err" id={`h-${p.chave}`}>
                            {erro?.campo(p.chave) ?? 'Use 26,8% ou 1/12'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="calc">{v && !invalido ? formatRate(v) : '—'}</td>
                    <td className="small muted">{p.observacao}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">Aceita percentual (26,8%), número decimal (0,268) ou fração (1/12). Frações são guardadas de forma exata.</p>
        <label className="small" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={conferidas} onChange={(e) => setConferidas(e.target.checked)} /> Confirmo que conferi estas premissas para {formatCompetencia(competencia)}
        </label>
        {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
        {ok && (
          <div className="notice ok" role="status" style={{ marginTop: 12 }}>
            Premissas salvas. Custos de {formatCompetencia(competencia)} recalculados.
          </div>
        )}
        <div className="actions" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-primary" disabled={salvando || PREMISSAS_CAMPOS.some((p) => !lidas[p.chave])}>
            {salvando ? 'Salvando…' : 'Salvar premissas'}
          </button>
        </div>
      </section>
      <section className="card">
        <h2>Histórico desta competência</h2>
        <p className="card-sub">Autoria e data das importações e das alterações de premissas.</p>
        {!historico.data?.length ? (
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
                {historico.data.map((h, i) => (
                  <tr key={i}>
                    <td style={{ whiteSpace: 'nowrap' }}>{dataHoraBR(h.created_at)}</td>
                    <td>{h.usuario ?? '—'}</td>
                    <td>
                      {h.entidade === 'arquivo' && `Importação do arquivo ${h.detalhes?.arquivo ?? ''}`}
                      {h.entidade === 'competencia' && (h.detalhes?.copiadaDe ? `Competência criada a partir de ${formatCompetencia(h.detalhes.copiadaDe)}` : 'Competência criada')}
                      {h.entidade === 'premissas' && (h.acao === 'importar' ? `Premissas importadas de ${h.detalhes?.origem ?? 'arquivo'}` : 'Premissas alteradas')}
                      {h.entidade === 'premissas' && h.detalhes?.depois && (
                        <div className="muted small">
                          {PREMISSAS_CAMPOS.filter((p) => !h.detalhes!.antes || h.detalhes!.antes[p.chave] !== h.detalhes!.depois![p.chave])
                            .map((p) => `${p.rotulo}: ${h.detalhes!.antes ? `${formatRate(h.detalhes!.antes[p.chave])} → ` : ''}${formatRate(h.detalhes!.depois![p.chave])}`)
                            .join(' · ') || (h.detalhes.conferidas ? 'marcadas como conferidas' : 'sem mudança de valores')}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="card">
        <h2>Excluir competência</h2>
        <p className="card-sub">Remove {formatCompetencia(competencia)} e todos os seus lançamentos. As demais competências não são afetadas.</p>
        <button type="button" className="btn btn-danger" onClick={() => void excluirCompetencia()}>
          Excluir {formatCompetencia(competencia)}
        </button>
      </section>
    </form>
  );
}
