import { useEffect, useState, type FormEvent } from 'react';
import { Link, Outlet, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { ApiError, api, useApi } from '../../api';
import { ModuleHeader, TopBar } from '../../components/Shell';
import { ErrorNotice, Field, Loading, Modal } from '../../components/ui';
import { MESES } from '../../../shared/dates';
import { formatCompetencia } from '../../../shared/format';
import type { CompetenciaCalculada, LancamentoCusto, Premissas } from '../../../shared/custos/engine';

export interface CompetenciaResp extends CompetenciaCalculada<LancamentoCusto & { id: number }> {
  id: number;
  competencia: string;
  premissas: Premissas;
  premissasOrigem: string;
  premissasConferidas: boolean;
  premissasAtualizadasEm: string;
  premissasAtualizadasPor: string | null;
}

export interface CustosCtx {
  competencia: string;
  dados: CompetenciaResp;
  recarregar: () => Promise<void>;
  competencias: { competencia: string }[];
}
export const useCustos = () => useOutletContext<CustosCtx>();

export function CustosLayout() {
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const lista = useApi<{ competencia: string; colaboradores: number; custoTotal: string }[]>('/api/custos/competencias');
  const [novaAberta, setNovaAberta] = useState(false);
  const escolhida = params.get('competencia') ?? '';
  const competencia = escolhida || lista.data?.[0]?.competencia || '';
  const dados = useApi<CompetenciaResp>(competencia ? `/api/custos/competencias/${competencia}` : null);
  const importacao = (loc.state as { importacao?: { arquivo: string; competencia: string; resumo: { lancamentos: { novos: number; atualizados: number; iguais: number }; ignorados: number } } } | null)
    ?.importacao;

  useEffect(() => {
    if (!escolhida && competencia) {
      const p = new URLSearchParams(params);
      p.set('competencia', competencia);
      setParams(p, { replace: true });
    }
  }, [escolhida, competencia, params, setParams]);

  const trocar = (c: string) => {
    const p = new URLSearchParams(params);
    p.set('competencia', c);
    setParams(p);
  };
  const recarregar = async () => {
    await Promise.all([dados.reload(), lista.reload()]);
  };

  let corpo;
  if (lista.error) corpo = <ErrorNotice error={lista.error} onRetry={lista.reload} />;
  else if (!lista.data) corpo = <Loading />;
  else if (lista.data.length === 0)
    corpo = (
      <div className="card empty">
        <img src="/brand/marca-n.png" alt="" />
        <h2>Nenhuma competência cadastrada</h2>
        <p>Importe a planilha de custo de folha e benefícios ou crie uma competência para cadastrar manualmente. Os valores fictícios do modelo só entram se você importar o exemplo.</p>
        <div className="actions">
          <Link className="btn btn-primary" to="/importar">
            Importar planilha
          </Link>
          <button className="btn" onClick={() => setNovaAberta(true)}>
            Cadastrar manualmente
          </button>
          <Link className="btn" to="/importar?exemplo=custos">
            Importar exemplo fictício
          </Link>
        </div>
      </div>
    );
  else if (dados.error) corpo = <ErrorNotice error={dados.error} onRetry={dados.reload} />;
  else if (!dados.data || dados.data.competencia !== competencia) corpo = <Loading />;
  else corpo = <Outlet context={{ competencia, dados: dados.data, recarregar, competencias: lista.data } satisfies CustosCtx} />;

  return (
    <>
      <TopBar linha="NEXO Gestão" modulo="Custo de Pessoal" />
      <ModuleHeader
        titulo="Custo de Pessoal"
        contexto={
          lista.data && lista.data.length > 0 ? (
            <>
              <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <span>Competência</span>
                <select value={competencia} onChange={(e) => trocar(e.target.value)}>
                  {lista.data.map((c) => (
                    <option key={c.competencia} value={c.competencia}>
                      {formatCompetencia(c.competencia)}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-sm" onClick={() => setNovaAberta(true)}>
                + Nova competência
              </button>
            </>
          ) : null
        }
        abas={[
          { to: '/custos', rotulo: 'Dashboard', end: true },
          { to: '/custos/colaboradores', rotulo: 'Colaboradores' },
          { to: '/custos/setores', rotulo: 'Resumo por setor' },
          { to: '/custos/premissas', rotulo: 'Premissas' },
        ]}
      />
      <div className="page">
        {importacao && (
          <div className="notice ok" role="status">
            <div className="grow">
              <strong>Importação concluída — {importacao.arquivo}</strong>
              {formatCompetencia(importacao.competencia)}: {importacao.resumo.lancamentos.novos} lançamentos novos, {importacao.resumo.lancamentos.atualizados} atualizados,{' '}
              {importacao.resumo.lancamentos.iguais} sem alteração{importacao.resumo.ignorados ? ` · ${importacao.resumo.ignorados} linha(s) com erro ignorada(s)` : ''}.
            </div>
            <button className="btn btn-sm" onClick={() => navigate(loc.pathname + loc.search, { replace: true, state: null })}>
              Fechar
            </button>
          </div>
        )}
        {corpo}
        <p className="muted small" style={{ marginTop: 28 }}>
          <Link to="/">← Início</Link>
        </p>
      </div>
      <Modal titulo="Nova competência" aberto={novaAberta} onFechar={() => setNovaAberta(false)} largura={520}>
        {novaAberta && (
          <NovaCompetencia
            existentes={lista.data?.map((c) => c.competencia) ?? []}
            onCriada={async (c) => {
              setNovaAberta(false);
              await lista.reload();
              trocar(c);
            }}
            onCancelar={() => setNovaAberta(false)}
          />
        )}
      </Modal>
    </>
  );
}

function NovaCompetencia({ existentes, onCriada, onCancelar }: { existentes: string[]; onCriada: (c: string) => void; onCancelar: () => void }) {
  const ultima = existentes[0];
  const sugestao = (() => {
    if (!ultima) {
      const d = new Date();
      return { mes: d.getMonth() + 1, ano: d.getFullYear() };
    }
    const [a, m] = ultima.split('-').map(Number);
    return m === 12 ? { mes: 1, ano: a + 1 } : { mes: m + 1, ano: a };
  })();
  const [mes, setMes] = useState(sugestao.mes);
  const [ano, setAno] = useState(sugestao.ano);
  const [copiarDe, setCopiarDe] = useState(ultima ?? '');
  const [erro, setErro] = useState<ApiError | null>(null);
  const comp = `${ano}-${String(mes).padStart(2, '0')}`;

  async function criar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    try {
      await api('/api/custos/competencias', { body: { competencia: comp, copiarDe: copiarDe || undefined } });
      onCriada(comp);
    } catch (err) {
      setErro(err as ApiError);
    }
  }

  return (
    <form onSubmit={criar} noValidate>
      <div className="form-grid">
        <Field label="Mês">
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))}>
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Ano" erro={erro?.campo('competencia')}>
          <input type="number" min={1950} max={2200} value={ano} onChange={(e) => setAno(Number(e.target.value))} />
        </Field>
      </div>
      {existentes.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <Field label="Ponto de partida" hint="Copiar cria uma cópia independente: alterar o novo mês não muda o mês de origem.">
            <select value={copiarDe} onChange={(e) => setCopiarDe(e.target.value)}>
              <option value="">Começar vazia (premissas do exemplo, para conferir)</option>
              {existentes.map((c) => (
                <option key={c} value={c}>
                  Copiar lançamentos e premissas de {formatCompetencia(c)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      {!existentes.length && <p className="muted small">A competência começa sem lançamentos e com as premissas do exemplo da planilha, marcadas para conferência.</p>}
      {erro && !erro.campos.length && <p className="form-error">{erro.message}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onCancelar}>
          Cancelar
        </button>
        <button className="btn btn-primary">Criar {formatCompetencia(comp)}</button>
      </div>
    </form>
  );
}
