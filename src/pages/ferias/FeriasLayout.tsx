import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router-dom';
import { useApi } from '../../api';
import { ModuleHeader, TopBar } from '../../components/Shell';
import { DateInput } from '../../components/ui';
import { formatDateBR, isValidISODate } from '../../../shared/dates';

export interface FeriasCtx {
  /** Data consultada (?ref=) ou '' para usar a referência padrão da configuração. */
  ref: string;
  refEfetiva: string;
  origem: 'hoje' | 'fixa' | 'consulta';
  hoje: string;
  versao: number;
  alterado: () => void;
}
export const useFerias = () => useOutletContext<FeriasCtx>();

interface ConfigResp {
  referenciaModo: 'hoje' | 'fixa';
  referenciaData: string | null;
  hoje: string;
}

export function descreverReferencia(data: string, origem: string, _hoje?: string) {
  if (origem === 'consulta') return `${formatDateBR(data)} (consulta a outra data)`;
  if (origem === 'fixa') return `${formatDateBR(data)} (data fixa da configuração)`;
  return `${formatDateBR(data)} (hoje)`;
}

/** Rótulo do cartão "De férias hoje": explicita a data quando a referência não é o dia atual. */
export function rotuloHoje(data: string, origem: string) {
  return origem === 'hoje' ? 'De férias hoje' : `De férias em ${formatDateBR(data)}`;
}

export function FeriasLayout() {
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  const navigate = useNavigate();
  const [versao, setVersao] = useState(0);
  const { data: cfg } = useApi<ConfigResp>(`/api/ferias/config?v=${versao}`);
  const ref = params.get('ref') ?? '';
  const hoje = cfg?.hoje ?? '';
  const refEfetiva = ref || (cfg?.referenciaModo === 'fixa' && cfg.referenciaData ? cfg.referenciaData : hoje);
  const origem: FeriasCtx['origem'] = ref ? (ref === hoje ? 'hoje' : 'consulta') : cfg?.referenciaModo === 'fixa' ? 'fixa' : 'hoje';
  const importacao = (loc.state as { importacao?: { arquivo: string; resumo: Record<string, { novos: number; atualizados: number; iguais: number }> & { ignorados: number } } } | null)?.importacao;

  function setRef(v: string) {
    const p = new URLSearchParams(params);
    if (v) p.set('ref', v);
    else p.delete('ref');
    setParams(p, { replace: true });
  }

  return (
    <>
      <TopBar linha="NEXO DP" modulo="Controle de Férias" />
      <ModuleHeader
        titulo="Controle de Férias"
        contexto={
          <>
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <span>Data de referência</span>
              <DateInput aria-label="Data de referência" value={refEfetiva} onChange={(v) => isValidISODate(v) && setRef(v)} />
            </label>
            {ref && (
              <button className="btn btn-sm" onClick={() => setRef('')}>
                Voltar para {cfg?.referenciaModo === 'fixa' ? 'a data padrão' : 'hoje'}
              </button>
            )}
            <span className="muted small">Usando {refEfetiva ? descreverReferencia(refEfetiva, origem, hoje) : '…'}</span>
          </>
        }
        abas={[
          { to: '/ferias', rotulo: 'Painel', end: true },
          { to: '/ferias/colaboradores', rotulo: 'Colaboradores' },
          { to: '/ferias/lancamentos', rotulo: 'Férias' },
          { to: '/ferias/calendario', rotulo: 'Calendário' },
          { to: '/ferias/config', rotulo: 'Config' },
        ]}
      />
      <div className="page">
        {importacao && (
          <div className="notice ok" role="status">
            <div className="grow">
              <strong>Importação concluída — {importacao.arquivo}</strong>
              Colaboradores: {importacao.resumo.colaboradores?.novos ?? 0} novos, {importacao.resumo.colaboradores?.atualizados ?? 0} atualizados, {importacao.resumo.colaboradores?.iguais ?? 0} sem
              alteração · Lançamentos: {importacao.resumo.lancamentos?.novos ?? 0} novos, {importacao.resumo.lancamentos?.atualizados ?? 0} atualizados, {importacao.resumo.lancamentos?.iguais ?? 0} sem
              alteração{importacao.resumo.ignorados ? ` · ${importacao.resumo.ignorados} linha(s) com erro ignorada(s)` : ''}.
            </div>
            <button className="btn btn-sm" onClick={() => navigate(loc.pathname + loc.search, { replace: true, state: null })}>
              Fechar
            </button>
          </div>
        )}
        {cfg ? <Outlet context={{ ref, refEfetiva, origem, hoje, versao, alterado: () => setVersao((v) => v + 1) } satisfies FeriasCtx} /> : null}
        <p className="muted small" style={{ marginTop: 28 }}>
          <Link to="/">← Início</Link>
        </p>
      </div>
    </>
  );
}
