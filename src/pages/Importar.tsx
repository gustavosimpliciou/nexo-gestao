import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useAuth } from '../auth';
import { TopBar } from '../components/Shell';
import { ErrorNotice, Icon, Loading } from '../components/ui';
import { MESES, formatDateBR } from '../../shared/dates';
import { formatCompetencia, formatRate } from '../../shared/format';
import { PREMISSAS_CAMPOS, type Premissas } from '../../shared/custos/engine';

interface Contagem {
  noArquivo: number;
  novos: number;
  iguais: number;
  alterados: number;
  conflitos: number;
  erros: number;
  naBaseForaDoArquivo: number;
}
interface Problema {
  tipo: 'erro' | 'conflito' | 'aviso';
  aba: string;
  linha: number | null;
  campo: string;
  mensagem: string;
  correcao: string;
}
interface Diferenca {
  tipo: string;
  chave: string;
  descricao: string;
  linha: number | null;
  campos: { campo: string; rotulo: string; atual: string; novo: string }[];
}
interface Conferencia {
  descricao: string;
  registrosConferidos: number;
  divergencias: { aba: string; linha: number; registro: string; campo: string; arquivo: string; calculado: string }[];
  indicadores: { rotulo: string; arquivo: string; calculado: string; ok: boolean }[];
  ok: boolean;
}
export interface Previa {
  id: string;
  modulo: 'ferias' | 'custos';
  arquivoNome: string;
  evidencias: string[];
  contagens: Record<string, Contagem>;
  diferencas: Diferenca[];
  problemas: Problema[];
  conferencia: Conferencia | null;
  podeConfirmar: boolean;
  bloqueios: string[];
  referencia?: { modo: 'hoje' | 'fixa'; data: string | null; descricao: string } | null;
  configuracao?: { alterada: boolean; aplicar: boolean; departamentosNovos: string[]; parametros: { diasDireito: number; limiteAtencao: number; limiteCritico: number } } | null;
  competencia?: { escolhida: string | null; sugerida: string | null; encontradas: { competencia: string; aba: string; linha: number; texto: string }[]; ambigua: boolean; existe: boolean };
  premissas?: { valores: Premissas; origem: string; alteradas: boolean };
}

const NOME_MODULO = { ferias: 'Controle de Férias · NEXO DP', custos: 'Custo de Pessoal · NEXO Gestão' };

export function Importar() {
  const { usuario } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState<ApiError | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const exemploIniciado = useRef(false);

  async function analisar(file: File) {
    setErro(null);
    setPrevia(null);
    setCarregando(true);
    try {
      setPrevia(await api<Previa>('/api/importacao/analisar', { raw: file, headers: { 'X-Arquivo-Nome': encodeURIComponent(file.name) } }));
    } catch (e) {
      setErro(e instanceof ApiError ? e : new ApiError(0, 'Falha ao enviar o arquivo.'));
    } finally {
      setCarregando(false);
    }
  }

  async function exemplo(modulo: 'ferias' | 'custos') {
    setErro(null);
    setPrevia(null);
    setCarregando(true);
    try {
      setPrevia(await api<Previa>(`/api/importacao/exemplo/${modulo}`, { method: 'POST' }));
    } catch (e) {
      setErro(e as ApiError);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    const ex = params.get('exemplo');
    if ((ex === 'ferias' || ex === 'custos') && !exemploIniciado.current) {
      exemploIniciado.current = true;
      void exemplo(ex);
    }
  }, [params]);

  async function cancelar() {
    if (previa) await api(`/api/importacao/${previa.id}`, { method: 'DELETE' }).catch(() => undefined);
    setPrevia(null);
  }

  return (
    <>
      <TopBar modulo="Importar planilha" linha="NEXO Gestão" />
      <div className="page" style={{ maxWidth: 1180 }}>
        <ol className="steps" aria-label="Etapas da importação">
          <li className={!previa ? 'on' : ''}>
            <b>1</b> Arquivo
          </li>
          <li className={previa ? 'on' : ''}>
            <b>2</b> Prévia e validação
          </li>
          <li>
            <b>3</b> Confirmação
          </li>
        </ol>
        <ErrorNotice error={erro} />
        {erro?.status === 422 && (
          <p className="muted small" style={{ marginTop: -8 }}>
            Dica: o sistema reconhece o modelo pelas abas e pelos cabeçalhos — a aba Colaboradores, sozinha, não basta.
          </p>
        )}
        {carregando && <Loading texto="Lendo e validando a planilha…" />}
        {!previa && !carregando && (
          <div className="card">
            <h2>Selecione a planilha</h2>
            <p className="card-sub">O sistema identifica se é o Controle de Férias ou o Custo de Pessoal, mostra a prévia e só grava depois da sua confirmação.</p>
            <div
              className={`dropzone ${over ? 'over' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), inputRef.current?.click())}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer.files[0];
                if (f) void analisar(f);
              }}
            >
              <div style={{ color: 'var(--gold)' }}>{Icon.importar(36)}</div>
              <p style={{ fontWeight: 600, margin: '8px 0 4px' }}>Arraste o arquivo .xlsx aqui ou clique para escolher</p>
              <p className="muted small" style={{ margin: 0 }}>
                Modelos aceitos: Controle_de_Ferias.xlsx e Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx (até 10 MB)
              </p>
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void analisar(f);
                }}
              />
            </div>
            <div className="actions" style={{ justifyContent: 'flex-start' }}>
              <span className="muted small" style={{ alignSelf: 'center' }}>
                Ou carregue os dados fictícios dos anexos:
              </span>
              {usuario?.permissoes.ferias && (
                <button className="btn btn-sm" onClick={() => void exemplo('ferias')}>
                  Exemplo de férias
                </button>
              )}
              {usuario?.permissoes.custos && (
                <button className="btn btn-sm" onClick={() => void exemplo('custos')}>
                  Exemplo de custos
                </button>
              )}
            </div>
          </div>
        )}
        {previa && <PreviaView previa={previa} onAtualizar={setPrevia} onCancelar={cancelar} onConcluida={(destino, estado) => navigate(destino, { state: { importacao: estado } })} />}
        <p style={{ marginTop: 24 }}>
          <Link to="/">← Voltar ao início</Link>
        </p>
      </div>
    </>
  );
}

function PreviaView({
  previa,
  onAtualizar,
  onCancelar,
  onConcluida,
}: {
  previa: Previa;
  onAtualizar: (p: Previa) => void;
  onCancelar: () => void;
  onConcluida: (destino: string, estado: unknown) => void;
}) {
  const [atualizar, setAtualizar] = useState(true);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<ApiError | null>(null);
  const comp = previa.competencia?.escolhida ?? '';
  const [mes, setMes] = useState(comp ? Number(comp.slice(5, 7)) : 0);
  const [ano, setAno] = useState(comp ? Number(comp.slice(0, 4)) : new Date().getFullYear());

  async function trocarCompetencia(m: number, a: number) {
    setMes(m);
    setAno(a);
    if (!m || !a || a < 1950 || a > 2200) return;
    try {
      onAtualizar(await api<Previa>(`/api/importacao/${previa.id}/previa`, { body: { competencia: `${a}-${String(m).padStart(2, '0')}` } }));
    } catch (e) {
      setErro(e as ApiError);
    }
  }

  async function confirmar() {
    setEnviando(true);
    setErro(null);
    try {
      const r = await api<{ destino: string; resumo: unknown; competencia: string | null }>(`/api/importacao/${previa.id}/confirmar`, {
        body: { competencia: previa.competencia?.escolhida ?? undefined, atualizarExistentes: atualizar },
      });
      onConcluida(r.destino, { arquivo: previa.arquivoNome, modulo: previa.modulo, resumo: r.resumo, competencia: r.competencia });
    } catch (e) {
      setErro(e as ApiError);
      setEnviando(false);
    }
  }

  const erros = previa.problemas.filter((p) => p.tipo === 'erro').length;
  const conflitos = previa.problemas.filter((p) => p.tipo === 'conflito').length;
  const avisos = previa.problemas.filter((p) => p.tipo === 'aviso').length;
  const temDiferencas = previa.diferencas.length > 0;

  return (
    <div className="stack">
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Modelo detectado: {NOME_MODULO[previa.modulo]}</h2>
            <p className="card-sub" style={{ marginBottom: 0 }}>
              Arquivo <strong>{previa.arquivoNome}</strong>
              {previa.evidencias.length > 0 && <> · identificado por {previa.evidencias.join('; ')}</>}
            </p>
          </div>
        </div>

        {previa.modulo === 'ferias' && previa.referencia && (
          <div className="notice info" style={{ marginTop: 14, marginBottom: 0 }}>
            <div>
              <strong>Data de referência</strong>
              {previa.referencia.descricao}. Painel e calendário serão reconstruídos a partir dos registros.
            </div>
          </div>
        )}

        {previa.modulo === 'custos' && previa.competencia && (
          <fieldset className="form-section" style={{ marginTop: 16 }}>
            <legend>Competência — confirme antes de gravar</legend>
            {previa.competencia.sugerida && !previa.competencia.ambigua && (
              <p className="small" style={{ marginTop: 0 }}>
                Detectamos <strong>{formatCompetencia(previa.competencia.sugerida)}</strong> no subtítulo ({previa.competencia.encontradas.map((e) => `aba ${e.aba}, linha ${e.linha}`).join('; ')}).
              </p>
            )}
            {previa.competencia.ambigua && (
              <p className="small form-error">O arquivo indica mais de uma competência: {[...new Set(previa.competencia.encontradas.map((e) => formatCompetencia(e.competencia)))].join(', ')}. Escolha a correta.</p>
            )}
            {!previa.competencia.sugerida && !previa.competencia.ambigua && <p className="small form-error">O arquivo não informa a competência. Escolha o mês e o ano.</p>}
            <div className="toolbar" style={{ marginBottom: 0 }}>
              <label className="field">
                <span>Mês</span>
                <select value={mes} onChange={(e) => void trocarCompetencia(Number(e.target.value), ano)}>
                  <option value={0}>Selecione…</option>
                  {MESES.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Ano</span>
                <input type="number" min={1950} max={2200} value={ano} onChange={(e) => void trocarCompetencia(mes, Number(e.target.value))} style={{ width: 110 }} />
              </label>
              {previa.competencia.escolhida && (
                <span className="small" style={{ alignSelf: 'center' }}>
                  {previa.competencia.existe
                    ? `${formatCompetencia(previa.competencia.escolhida)} já existe na base: os lançamentos serão comparados por matrícula.`
                    : `${formatCompetencia(previa.competencia.escolhida)} será criada.`}
                </span>
              )}
            </div>
          </fieldset>
        )}
      </div>

      <div className="card">
        <h2>Resumo dos registros</h2>
        <p className="card-sub">Registros novos são incluídos; os já existentes iguais permanecem como estão; os da base que não estão no arquivo são mantidos.</p>
        <div className="table-wrap flat">
          <table className="table">
            <thead>
              <tr>
                <th>Registro</th>
                <th className="num">No arquivo</th>
                <th className="num">Novos</th>
                <th className="num">Já existentes (iguais)</th>
                <th className="num">Com diferenças</th>
                <th className="num">Conflitos</th>
                <th className="num">Erros</th>
                <th className="num">Na base e fora do arquivo</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(previa.contagens).map(([nome, c]) => (
                <tr key={nome}>
                  <td>{nome}</td>
                  <td className="num">{c.noArquivo}</td>
                  <td className="num">{c.novos}</td>
                  <td className="num">{c.iguais}</td>
                  <td className="num">{c.alterados}</td>
                  <td className="num">{c.conflitos}</td>
                  <td className="num">{c.erros}</td>
                  <td className="num">{c.naBaseForaDoArquivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {previa.modulo === 'ferias' && previa.configuracao && (
          <p className="small" style={{ marginBottom: 0 }}>
            Configuração do arquivo: {previa.configuracao.parametros.diasDireito} dias de direito · Atenção até {previa.configuracao.parametros.limiteAtencao} dias · Crítico até{' '}
            {previa.configuracao.parametros.limiteCritico} dias{previa.configuracao.departamentosNovos.length > 0 && <> · departamentos a incluir: {previa.configuracao.departamentosNovos.join(', ')}</>}.
          </p>
        )}
        {previa.modulo === 'custos' && previa.premissas && (
          <div style={{ marginTop: 14 }}>
            <strong className="small">Premissas que serão usadas</strong> <span className="muted small">— origem: {previa.premissas.origem}</span>
            <div className="tiles" style={{ marginTop: 8 }}>
              {PREMISSAS_CAMPOS.map((p) => (
                <div className="tile" key={p.chave}>
                  <div className="tile-label">{p.rotulo}</div>
                  <div className="tile-value" style={{ fontSize: 15 }}>
                    {formatRate(previa.premissas!.valores[p.chave])}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {temDiferencas && (
        <div className="card">
          <h2>Diferenças em registros existentes ({previa.diferencas.length})</h2>
          <p className="card-sub">Confira os valores atuais e os do arquivo antes de aplicar a atualização.</p>
          <div className="table-wrap" style={{ maxHeight: 360 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Registro</th>
                  <th>Linha</th>
                  <th>Campo</th>
                  <th>Valor atual</th>
                  <th>Valor do arquivo</th>
                </tr>
              </thead>
              <tbody>
                {previa.diferencas.flatMap((d) =>
                  d.campos.map((c, i) => (
                    <tr key={`${d.chave}-${c.campo}`}>
                      <td>{i === 0 ? `${d.tipo}: ${d.descricao}` : ''}</td>
                      <td>{i === 0 && d.linha ? d.linha : ''}</td>
                      <td>{c.rotulo}</td>
                      <td className="diff-old">{c.atual}</td>
                      <td className="diff-new">{c.novo}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          <label className="small" style={{ display: 'flex', gap: 8, marginTop: 12, alignItems: 'center' }}>
            <input type="checkbox" checked={atualizar} onChange={(e) => setAtualizar(e.target.checked)} /> Atualizar os registros existentes com os valores do arquivo
          </label>
        </div>
      )}

      <div className="card">
        <h2>
          Validação · {erros} erro{erros === 1 ? '' : 's'}, {conflitos} conflito{conflitos === 1 ? '' : 's'}, {avisos} aviso{avisos === 1 ? '' : 's'}
        </h2>
        {previa.problemas.length === 0 ? (
          <p className="card-sub" style={{ marginBottom: 0 }}>
            Nenhum problema encontrado.
          </p>
        ) : (
          <>
            <p className="card-sub">Linhas com erro ou conflito não serão importadas. Corrija o arquivo e importe de novo para incluí-las.</p>
            <div className="table-wrap" style={{ maxHeight: 380 }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Tipo</th>
                    <th>Aba</th>
                    <th className="num">Linha</th>
                    <th>Campo</th>
                    <th>Problema</th>
                    <th>Correção esperada</th>
                  </tr>
                </thead>
                <tbody>
                  {previa.problemas.map((p, i) => (
                    <tr key={i}>
                      <td className={`tipo-${p.tipo}`}>{p.tipo === 'erro' ? 'Erro' : p.tipo === 'conflito' ? 'Conflito' : 'Aviso'}</td>
                      <td>{p.aba}</td>
                      <td className="num">{p.linha ?? '—'}</td>
                      <td>{p.campo}</td>
                      <td>{p.mensagem}</td>
                      <td>{p.correcao}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {previa.conferencia && (
        <div className="card">
          <h2>Conferência com os resultados salvos no arquivo {previa.conferencia.ok ? '· OK' : '· com divergências'}</h2>
          <p className="card-sub">{previa.conferencia.descricao}</p>
          {previa.conferencia.indicadores.length > 0 && (
            <div className="table-wrap flat">
              <table className="table">
                <thead>
                  <tr>
                    <th>Indicador</th>
                    <th className="num">No arquivo</th>
                    <th className="num">Calculado pelo sistema</th>
                    <th>Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {previa.conferencia.indicadores.map((k) => (
                    <tr key={k.rotulo}>
                      <td>{k.rotulo}</td>
                      <td className="num">{k.arquivo}</td>
                      <td className="num">{k.calculado}</td>
                      <td>{k.ok ? <span className="badge st-quitado">Confere</span> : <span className="badge st-critico">Diverge</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="small" style={{ marginBottom: 0 }}>
            {previa.conferencia.registrosConferidos} registros conferidos linha a linha · {previa.conferencia.divergencias.length} divergência(s).
          </p>
          {previa.conferencia.divergencias.length > 0 && (
            <ul className="small">
              {previa.conferencia.divergencias.slice(0, 30).map((d, i) => (
                <li key={i}>
                  Aba {d.aba}, linha {d.linha} ({d.registro}) — {d.campo}: arquivo {d.arquivo}, sistema {d.calculado}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {previa.bloqueios.length > 0 && (
        <div className="notice warn" role="alert">
          <div>
            <strong>Antes de gravar</strong>
            {previa.bloqueios.join(' ')}
          </div>
        </div>
      )}
      <ErrorNotice error={erro} />
      <div className="actions">
        <button className="btn" onClick={onCancelar} disabled={enviando}>
          Cancelar
        </button>
        <button className="btn btn-primary" onClick={() => void confirmar()} disabled={!previa.podeConfirmar || enviando}>
          {enviando
            ? 'Gravando…'
            : previa.modulo === 'custos' && previa.competencia?.escolhida
              ? `Confirmar importação de ${formatCompetencia(previa.competencia.escolhida)}`
              : 'Confirmar importação'}
        </button>
      </div>
      {previa.modulo === 'ferias' && previa.referencia?.data && <p className="muted small">Referência fixa: {formatDateBR(previa.referencia.data)}</p>}
    </div>
  );
}
