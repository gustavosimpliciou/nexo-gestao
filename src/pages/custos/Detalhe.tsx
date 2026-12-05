import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, useApi } from '../../api';
import { ErrorNotice, Field, Loading, MoneyInput } from '../../components/ui';
import { formatBRL, formatCompetencia, formatRate } from '../../../shared/format';
import { D } from '../../../shared/decimal';
import { CAMPOS_BENEFICIOS, CAMPOS_REMUNERACAO, CAMPOS_VALOR, memoriaCalculo, type CampoValor, type LancamentoCusto, type LinhaMemoria, type Premissas } from '../../../shared/custos/engine';
import { useCustos } from './CustosLayout';

interface DetalheResp {
  competencia: string;
  premissas: Premissas;
  premissasOrigem: string;
  lancamento: LancamentoCusto & { id: number };
  memoria: LinhaMemoria[];
}

const valido = (v: string) => {
  if (v === '') return true;
  if (v.startsWith('invalido:')) return false;
  try {
    return new D(v).isFinite();
  } catch {
    return false;
  }
};

export function CustosDetalhe() {
  const { id } = useParams();
  const novo = id === 'novo';
  const { competencia, dados, recarregar } = useCustos();
  const navigate = useNavigate();
  const detalhe = useApi<DetalheResp>(novo ? null : `/api/custos/lancamentos/${id}`);
  const vazio = () => ({ matricula: '', nome: '', setor: '', cargo: '', ...Object.fromEntries(CAMPOS_VALOR.map((k) => [k, ''])) }) as Record<string, string>;
  const [f, setF] = useState<Record<string, string> | null>(novo ? vazio() : null);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [salvoOk, setSalvoOk] = useState(false);

  const l = detalhe.data?.lancamento;
  useEffect(() => {
    if (l) setF({ matricula: l.matricula, nome: l.nome, setor: l.setor, cargo: l.cargo, ...Object.fromEntries(CAMPOS_VALOR.map((k) => [k, l[k]])) });
  }, [l]);

  const premissas = novo ? dados.premissas : (detalhe.data?.premissas ?? dados.premissas);
  const valoresOk = f ? CAMPOS_VALOR.every((k) => valido(f[k])) : false;
  // Mesma função usada pelo servidor: a prévia é recalculada a cada digitação.
  const memoria = useMemo(() => {
    if (!f || !valoresOk) return null;
    const vals = Object.fromEntries(CAMPOS_VALOR.map((k) => [k, f[k] === '' ? '0' : f[k]])) as Record<CampoValor, string>;
    return memoriaCalculo(vals, premissas);
  }, [f, valoresOk, premissas]);
  const alterado = useMemo(() => {
    if (novo) return true;
    if (!f || !l) return false;
    return (['matricula', 'nome', 'setor', 'cargo'] as const).some((k) => f[k] !== l[k]) || CAMPOS_VALOR.some((k) => !valido(f[k]) || !new D(f[k] || '0').equals(new D(l[k])));
  }, [f, l, novo]);

  if (detalhe.error) return <ErrorNotice error={detalhe.error} onRetry={detalhe.reload} />;
  if (!f) return <Loading />;
  if (!novo && detalhe.data && detalhe.data.competencia !== competencia)
    return (
      <div className="notice warn">
        Este lançamento pertence a {formatCompetencia(detalhe.data.competencia)}.{' '}
        <Link to={`/custos/colaboradores/${id}?competencia=${detalhe.data.competencia}`}>Abrir na competência correta</Link>
      </div>
    );

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!f) return;
    setSalvando(true);
    setErro(null);
    setSalvoOk(false);
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.startsWith('invalido:') ? v.slice(9) : v]));
    try {
      if (novo) {
        const r = await api<DetalheResp>(`/api/custos/competencias/${competencia}/lancamentos`, { body });
        await recarregar();
        navigate(`/custos/colaboradores/${r.lancamento.id}?competencia=${competencia}`, { replace: true });
      } else {
        await api(`/api/custos/lancamentos/${id}`, { method: 'PUT', body });
        await Promise.all([detalhe.reload(), recarregar()]);
        setSalvoOk(true);
      }
    } catch (err) {
      setErro(err as ApiError);
    } finally {
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!window.confirm(`Excluir o lançamento de ${f?.nome} em ${formatCompetencia(competencia)}? Essa ação não pode ser desfeita.`)) return;
    try {
      await api(`/api/custos/lancamentos/${id}`, { method: 'DELETE' });
      await recarregar();
      navigate(`/custos/colaboradores?competencia=${competencia}`);
    } catch (err) {
      setErro(err as ApiError);
    }
  }

  const resultado = (chave: LinhaMemoria['chave']) => memoria?.find((m) => m.chave === chave)?.valor ?? null;
  const setores = dados.setores.map((s) => s.setor);
  const campoMoeda = (k: CampoValor, rotulo: string) => (
    <Field key={k} label={rotulo} erro={erro?.campo(k) ?? (!valido(f[k]) ? 'Valor numérico inválido (ex.: 1.234,56).' : undefined)} editavel>
      <MoneyInput value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />
    </Field>
  );

  return (
    <>
      <p style={{ marginTop: 0 }}>
        <Link to={`/custos/colaboradores?competencia=${competencia}`}>← Voltar à lista de {formatCompetencia(competencia)}</Link>
      </p>
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <form className="card" onSubmit={salvar} noValidate>
          <h2>{novo ? 'Novo lançamento' : `${f.matricula} · ${l?.nome ?? ''}`}</h2>
          <p className="card-sub">
            Competência {formatCompetencia(competencia)}. Os valores ficam guardados neste mês: alterar o setor ou o salário aqui não muda outras competências.
          </p>
          <fieldset className="form-section">
            <legend>
              Identificação <span className="tag-input">Editável</span>
            </legend>
            <div className="form-grid">
              <Field label="Matrícula" erro={erro?.campo('matricula')} editavel hint="Zeros à esquerda são preservados">
                <input value={f.matricula} onChange={(e) => setF({ ...f, matricula: e.target.value })} autoFocus={novo} />
              </Field>
              <Field label="Nome" erro={erro?.campo('nome')} editavel>
                <input value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />
              </Field>
              <Field label="Setor" erro={erro?.campo('setor')} editavel>
                <input list="lista-setores" value={f.setor} onChange={(e) => setF({ ...f, setor: e.target.value })} />
              </Field>
              <Field label="Cargo" editavel>
                <input value={f.cargo} onChange={(e) => setF({ ...f, cargo: e.target.value })} />
              </Field>
            </div>
            <datalist id="lista-setores">
              {setores.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </fieldset>
          <fieldset className="form-section">
            <legend>
              Remuneração <span className="tag-input">Editável</span>
            </legend>
            <div className="form-grid">{CAMPOS_REMUNERACAO.map((c) => campoMoeda(c.chave, c.rotulo))}</div>
          </fieldset>
          <fieldset className="form-section">
            <legend>
              Benefícios <span className="tag-input">Editável</span>
            </legend>
            <div className="form-grid">{CAMPOS_BENEFICIOS.map((c) => campoMoeda(c.chave, c.rotulo))}</div>
          </fieldset>
          {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
          {salvoOk && !alterado && (
            <div className="notice ok" role="status">
              Lançamento salvo. Dashboard e resumo por setor de {formatCompetencia(competencia)} recalculados.
            </div>
          )}
          <div className="actions">
            {!novo && (
              <button type="button" className="btn btn-danger left" onClick={() => void excluir()}>
                Excluir
              </button>
            )}
            <Link className="btn" to={`/custos/colaboradores?competencia=${competencia}`}>
              Cancelar
            </Link>
            <button className="btn btn-primary" disabled={salvando || !alterado || !valoresOk}>
              {salvando ? 'Salvando…' : novo ? 'Cadastrar' : 'Salvar alterações'}
            </button>
          </div>
        </form>

        <section className="card">
          <div className="card-head">
            <h2>Composição do custo</h2>
            <span className="tag-auto">{alterado && !novo ? 'Prévia não salva' : 'Calculado'}</span>
          </div>
          <p className="card-sub">Premissas de {formatCompetencia(competencia)}: {premissasResumo(premissas)}.</p>
          {!memoria ? (
            <p className="form-error">Corrija os valores inválidos para ver o cálculo.</p>
          ) : (
            <>
              <div className="tiles">
                <div className="tile">
                  <div className="tile-label">Total de proventos</div>
                  <div className="tile-value">{formatBRL(resultado('totalProventos'))}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Encargos e provisões</div>
                  <div className="tile-value">{formatBRL(resultado('totalEncargos'))}</div>
                </div>
                <div className="tile">
                  <div className="tile-label">Total de benefícios</div>
                  <div className="tile-value">{formatBRL(resultado('totalBeneficios'))}</div>
                </div>
                <div className="tile destaque">
                  <div className="tile-label">Custo total</div>
                  <div className="tile-value">{formatBRL(resultado('custoTotal'))}</div>
                </div>
              </div>
              <h3 style={{ fontSize: 14, margin: '16px 0 8px', color: 'var(--green)' }}>Memória de cálculo</h3>
              <div className="table-wrap flat">
                <table className="table memoria">
                  <thead>
                    <tr>
                      <th className="th-calc">Resultado e fórmula</th>
                      <th className="th-calc num">Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memoria.map((m) => (
                      <tr key={m.chave}>
                        <td>
                          <strong>{m.rotulo}</strong>
                          <div className="formula">{m.formula}</div>
                          <div className="termos">{m.termos.map((t) => `${t.rotulo}: ${t.tipo === 'taxa' ? formatRate(t.valor) : formatBRL(t.valor)}`).join(' · ')}</div>
                        </td>
                        <td className="calc num" title={`Precisão interna: ${m.valor}`}>
                          {formatBRL(m.valor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted small" style={{ marginBottom: 0 }}>
                Cálculo em aritmética decimal com precisão total; o arredondamento para centavos acontece só na exibição. Passe o mouse sobre um valor para ver a precisão interna.
              </p>
            </>
          )}
        </section>
      </div>
    </>
  );
}

function premissasResumo(p: Premissas) {
  return `INSS/RAT/terceiros ${formatRate(p.inssRatTerceiros)}, FGTS ${formatRate(p.fgts)}, 13º ${formatRate(p.provisao13)}, férias ${formatRate(p.provisaoFerias)}, encargos s/ provisões ${formatRate(p.encargosProvisoes)}`;
}
