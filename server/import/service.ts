import { createHash, randomUUID } from 'node:crypto';
import { type DB, audit, transaction } from '../db';
import type { AuthUser } from '../auth';
import { readWorkbook } from './workbook';
import { detectarModelo } from './detect';
import { parseFerias } from './feriasParser';
import { parseCustos } from './custosParser';
import type { ContagemRegistros, CustosPayload, Diferenca, FeriasPayload, ImportPayload, Problema } from './types';
import { ensureDepartamento, getConfig, loadDataset } from '../services/feriasService';
import { CUSTOS_COLUNAS, ORIGEM_EXEMPLO, PREMISSAS_COLUNAS, findCompetencia, insertLancamento, loadLancamentos } from '../services/custosService';
import { formatDateBR } from '../../shared/dates';
import { formatBRL, formatCompetencia, formatRate, isValidCompetencia } from '../../shared/format';
import { D, parseRate } from '../../shared/decimal';
import { calcularFerias, type ColaboradorFerias, type LancamentoFerias } from '../../shared/ferias/engine';
import { CAMPOS_BENEFICIOS, CAMPOS_REMUNERACAO, CAMPOS_VALOR, PREMISSAS_CAMPOS, PREMISSAS_EXEMPLO, calcularCompetencia, type Premissas } from '../../shared/custos/engine';

export class ImportError extends Error {
  constructor(
    public status: number,
    message: string,
    public detalhes?: unknown,
  ) {
    super(message);
  }
}

const PREVIEW_TTL_MIN = 60;
const ROTULO_VALOR: Record<string, string> = Object.fromEntries([...CAMPOS_REMUNERACAO, ...CAMPOS_BENEFICIOS].map((c) => [c.chave, c.rotulo]));

interface PreviewRow {
  id: string;
  company_id: number;
  user_id: number;
  modulo: 'ferias' | 'custos';
  arquivo_nome: string;
  arquivo_hash: string;
  payload: string;
  created_at: string;
}

const contagemVazia = (): ContagemRegistros => ({ noArquivo: 0, novos: 0, iguais: 0, alterados: 0, conflitos: 0, erros: 0, naBaseForaDoArquivo: 0 });

// ================================================================ análise do arquivo

export async function analisarArquivo(db: DB, user: AuthUser, buffer: Buffer, arquivoNome: string, opcoes: { competencia?: string } = {}) {
  if (!buffer?.length) throw new ImportError(400, 'Selecione um arquivo .xlsx.');
  if (!/\.xlsx$/i.test(arquivoNome)) throw new ImportError(400, 'O arquivo precisa estar no formato .xlsx (Excel).');
  let wb;
  try {
    wb = await readWorkbook(buffer);
  } catch {
    throw new ImportError(400, 'Não foi possível ler o arquivo. Confirme que é uma planilha .xlsx válida e que não está protegida por senha.');
  }
  const det = detectarModelo(wb);
  if (!det.modulo) throw new ImportError(422, det.motivo ?? 'Modelo não reconhecido.', { evidencias: det.evidencias });
  if (!user.perms[det.modulo])
    throw new ImportError(403, det.modulo === 'ferias' ? 'O arquivo é do Controle de Férias, e seu usuário não tem acesso a esse módulo.' : 'O arquivo é do Custo de Pessoal, e seu usuário não tem acesso a esse módulo.');

  const payload: ImportPayload = det.modulo === 'ferias' ? parseFerias(wb) : parseCustos(wb);
  const id = randomUUID();
  const hash = createHash('sha256').update(buffer).digest('hex');
  db.prepare(`DELETE FROM import_previews WHERE created_at < datetime('now', ?)`).run(`-${PREVIEW_TTL_MIN} minutes`);
  db.prepare('INSERT INTO import_previews (id, company_id, user_id, modulo, arquivo_nome, arquivo_hash, payload) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    user.companyId,
    user.id,
    det.modulo,
    arquivoNome,
    hash,
    JSON.stringify(payload),
  );
  return montarPrevia(db, user, id, opcoes, det.evidencias);
}

function carregarPrevia(db: DB, user: AuthUser, id: string): PreviewRow {
  const row = db
    .prepare(`SELECT * FROM import_previews WHERE id = ? AND company_id = ? AND user_id = ? AND created_at >= datetime('now', ?)`)
    .get(id, user.companyId, user.id, `-${PREVIEW_TTL_MIN} minutes`) as PreviewRow | undefined;
  if (!row) throw new ImportError(404, 'Prévia expirada ou inexistente. Selecione o arquivo novamente.');
  if (!user.perms[row.modulo]) throw new ImportError(403, 'Seu usuário não tem acesso a este módulo.');
  return row;
}

export function descartarPrevia(db: DB, user: AuthUser, id: string) {
  db.prepare('DELETE FROM import_previews WHERE id = ? AND company_id = ? AND user_id = ?').run(id, user.companyId, user.id);
}

export function montarPrevia(db: DB, user: AuthUser, id: string, opcoes: { competencia?: string } = {}, evidencias: string[] = []) {
  const row = carregarPrevia(db, user, id);
  const payload = JSON.parse(row.payload) as ImportPayload;
  const base = { id, modulo: row.modulo, arquivoNome: row.arquivo_nome, evidencias };
  if (payload.modulo === 'ferias') {
    const plano = planoFerias(db, user.companyId, payload);
    return { ...base, ...resumoPlanoFerias(plano, payload) };
  }
  return { ...base, ...previaCustos(db, user.companyId, payload, opcoes.competencia) };
}

const ordenarProblemas = (p: Problema[]) => {
  const peso = { erro: 0, conflito: 1, aviso: 2 } as const;
  return [...p].sort((a, b) => peso[a.tipo] - peso[b.tipo] || a.aba.localeCompare(b.aba) || (a.linha ?? 0) - (b.linha ?? 0));
};

// ================================================================ férias

interface PlanoFerias {
  problemas: Problema[];
  colaboradores: { novos: FeriasPayload['colaboradores']; alterados: { id: number; dados: FeriasPayload['colaboradores'][number] }[]; iguais: number };
  lancamentos: { novos: FeriasPayload['lancamentos']; alterados: { id: number; dados: FeriasPayload['lancamentos'][number] }[]; iguais: number; invalidos: number };
  config: { aplicar: boolean; alterada: boolean; departamentosNovos: string[] };
  diferencas: Diferenca[];
  contagens: { colaboradores: ContagemRegistros; lancamentos: ContagemRegistros };
}

function planoFerias(db: DB, companyId: number, payload: FeriasPayload): PlanoFerias {
  const problemas = [...payload.problemas];
  const ds = loadDataset(db, companyId);
  const cfg = getConfig(db, companyId);
  const dbColab = new Map(ds.colaboradores.map((c) => [c.codigo, c]));
  const diferencas: Diferenca[] = [];

  const cColab = contagemVazia();
  cColab.noArquivo = payload.colaboradores.length;
  cColab.erros = payload.problemas.filter((p) => p.tipo === 'erro' && p.aba === 'Colaboradores').length;
  cColab.conflitos = payload.problemas.filter((p) => p.tipo === 'conflito' && p.aba === 'Colaboradores').length;
  const plano: PlanoFerias = {
    problemas,
    colaboradores: { novos: [], alterados: [], iguais: 0 },
    lancamentos: { novos: [], alterados: [], iguais: 0, invalidos: 0 },
    config: { aplicar: false, alterada: false, departamentosNovos: [] },
    diferencas,
    contagens: { colaboradores: cColab, lancamentos: contagemVazia() },
  };

  for (const c of payload.colaboradores) {
    const atual = dbColab.get(c.codigo);
    if (!atual) {
      plano.colaboradores.novos.push(c);
      continue;
    }
    const campos: Diferenca['campos'] = [];
    const cmp = (campo: keyof ColaboradorFerias, rotulo: string, a: string, n: string, fmt = (x: string) => x) => {
      if (a !== n) campos.push({ campo, rotulo, atual: fmt(a), novo: fmt(n) });
    };
    cmp('nome', 'Nome', atual.nome, c.nome);
    cmp('departamento', 'Departamento', atual.departamento, c.departamento);
    cmp('cargo', 'Cargo', atual.cargo, c.cargo);
    cmp('dataAdmissao', 'Data de admissão', atual.dataAdmissao, c.dataAdmissao, formatDateBR);
    if (campos.length) {
      plano.colaboradores.alterados.push({ id: atual.id, dados: c });
      diferencas.push({ tipo: 'Colaborador', chave: c.codigo, descricao: `${c.codigo} · ${c.nome}`, linha: c.linha, campos });
    } else plano.colaboradores.iguais++;
  }
  const codigosArquivo = new Set(payload.colaboradores.map((c) => c.codigo));
  cColab.novos = plano.colaboradores.novos.length;
  cColab.alterados = plano.colaboradores.alterados.length;
  cColab.iguais = plano.colaboradores.iguais;
  cColab.naBaseForaDoArquivo = ds.colaboradores.filter((c) => !codigosArquivo.has(c.codigo)).length;

  const cLanc = plano.contagens.lancamentos;
  cLanc.noArquivo = payload.lancamentos.length;
  cLanc.erros = payload.problemas.filter((p) => p.tipo === 'erro' && p.aba === 'Férias').length;
  cLanc.conflitos = payload.problemas.filter((p) => p.tipo === 'conflito' && p.aba === 'Férias').length;
  const casados = new Set<number>();
  for (const l of payload.lancamentos) {
    const colabDb = dbColab.get(l.codigo);
    if (!colabDb && !codigosArquivo.has(l.codigo)) {
      problemas.push({
        tipo: 'erro',
        aba: 'Férias',
        linha: l.linha,
        campo: 'ID do colaborador',
        mensagem: `ID ${l.codigo} não encontrado no cadastro.`,
        correcao: 'Cadastre a pessoa na aba Colaboradores ou corrija o ID do lançamento.',
      });
      plano.lancamentos.invalidos++;
      cLanc.erros++;
      continue;
    }
    const existente = colabDb ? ds.lancamentos.find((x) => x.colaboradorId === colabDb.id && x.dataInicio === l.dataInicio && !casados.has(x.id)) : undefined;
    if (!existente) {
      plano.lancamentos.novos.push(l);
      continue;
    }
    casados.add(existente.id);
    const campos: Diferenca['campos'] = [];
    if (existente.dataFim !== l.dataFim) campos.push({ campo: 'dataFim', rotulo: 'Fim', atual: formatDateBR(existente.dataFim), novo: formatDateBR(l.dataFim) });
    if (existente.aprovacao !== l.aprovacao) campos.push({ campo: 'aprovacao', rotulo: 'Aprovação', atual: existente.aprovacao, novo: l.aprovacao });
    if (existente.observacoes !== l.observacoes) campos.push({ campo: 'observacoes', rotulo: 'Observações', atual: existente.observacoes || '—', novo: l.observacoes || '—' });
    if (campos.length) {
      plano.lancamentos.alterados.push({ id: existente.id, dados: l });
      diferencas.push({ tipo: 'Lançamento de férias', chave: `${l.codigo}|${l.dataInicio}`, descricao: `${l.codigo} · início ${formatDateBR(l.dataInicio)}`, linha: l.linha, campos });
    } else plano.lancamentos.iguais++;
  }
  cLanc.novos = plano.lancamentos.novos.length;
  cLanc.alterados = plano.lancamentos.alterados.length;
  cLanc.iguais = plano.lancamentos.iguais;
  cLanc.naBaseForaDoArquivo = ds.lancamentos.filter((x) => !casados.has(x.id)).length;

  if (payload.config) {
    const temErroConfig = payload.problemas.some((p) => p.aba === 'Config' && p.tipo === 'erro');
    const pc = payload.config;
    const campos: Diferenca['campos'] = [];
    const refAtual = cfg.referenciaModo === 'hoje' ? 'Dia atual (dinâmica)' : `Data fixa ${formatDateBR(cfg.referenciaData)}`;
    const refNova = pc.referenciaModo === 'hoje' ? 'Dia atual (dinâmica)' : `Data fixa ${formatDateBR(pc.referenciaData)}`;
    if (refAtual !== refNova) campos.push({ campo: 'referencia', rotulo: 'Data de referência', atual: refAtual, novo: refNova });
    if (cfg.parametros.diasDireito !== pc.parametros.diasDireito) campos.push({ campo: 'diasDireito', rotulo: 'Dias de direito', atual: String(cfg.parametros.diasDireito), novo: String(pc.parametros.diasDireito) });
    if (cfg.parametros.limiteAtencao !== pc.parametros.limiteAtencao) campos.push({ campo: 'limiteAtencao', rotulo: 'Limite de atenção (dias)', atual: String(cfg.parametros.limiteAtencao), novo: String(pc.parametros.limiteAtencao) });
    if (cfg.parametros.limiteCritico !== pc.parametros.limiteCritico) campos.push({ campo: 'limiteCritico', rotulo: 'Limite crítico (dias)', atual: String(cfg.parametros.limiteCritico), novo: String(pc.parametros.limiteCritico) });
    const deptosArquivo = [...pc.departamentos, ...payload.colaboradores.map((c) => c.departamento)];
    plano.config.departamentosNovos = [...new Set(deptosArquivo)].filter((d) => d && !cfg.departamentos.includes(d));
    if (plano.config.departamentosNovos.length)
      campos.push({ campo: 'departamentos', rotulo: 'Departamentos a incluir', atual: cfg.departamentos.join(', ') || '—', novo: plano.config.departamentosNovos.join(', ') });
    plano.config.aplicar = !temErroConfig;
    const nuncaConfigurada = cfg.atualizadoEm === null || cfg.atualizadoPor === null;
    plano.config.alterada = campos.length > 0;
    // Na primeira importação a configuração é inicial, não uma diferença em registro existente.
    if (campos.length && !temErroConfig && !nuncaConfigurada)
      diferencas.unshift({ tipo: 'Configuração', chave: 'config', descricao: 'Parâmetros da aba Config', linha: null, campos });
  }
  return plano;
}

function conferenciaFerias(payload: FeriasPayload) {
  const ref = payload.cache.referencia;
  if (!ref) return null;
  const colaboradores: ColaboradorFerias[] = payload.colaboradores.map((c, i) => ({ id: i + 1, codigo: c.codigo, nome: c.nome, departamento: c.departamento, cargo: c.cargo, dataAdmissao: c.dataAdmissao }));
  const idPorCodigo = new Map(colaboradores.map((c) => [c.codigo, c.id]));
  const lancamentos: LancamentoFerias[] = payload.lancamentos
    .filter((l) => idPorCodigo.has(l.codigo))
    .map((l, i) => ({ id: i + 1, colaboradorId: idPorCodigo.get(l.codigo)!, dataInicio: l.dataInicio, dataFim: l.dataFim, aprovacao: l.aprovacao, observacoes: '' }));
  const r = calcularFerias({ parametros: payload.config?.parametros ?? { diasDireito: 30, limiteAtencao: 90, limiteCritico: 30 }, departamentos: payload.config?.departamentos ?? [], colaboradores, lancamentos }, ref);

  const divergencias: { aba: string; linha: number; registro: string; campo: string; arquivo: string; calculado: string }[] = [];
  let conferidos = 0;
  for (const c of r.colaboradores) {
    const cache = payload.cache.colaboradores[c.codigo];
    if (!cache) continue;
    conferidos++;
    const pares: [string, unknown, unknown][] = [
      ['Dias gozados', cache.diasGozados, c.diasGozados],
      ['Dias agendados', cache.diasAgendados, c.diasAgendados],
      ['Saldo a programar', cache.saldo, c.saldoAProgramar],
      ['Dias até o limite', cache.diasAteLimite, c.diasAteLimite],
      ['Status', cache.status, c.status],
    ];
    for (const [campo, a, b] of pares)
      if ((a ?? null) !== (b ?? null)) divergencias.push({ aba: 'Colaboradores', linha: cache.linha, registro: c.codigo, campo, arquivo: String(a ?? '—'), calculado: String(b ?? '—') });
  }
  let lancConferidos = 0;
  r.lancamentos.forEach((l, i) => {
    const cache = payload.cache.lancamentos[i];
    if (!cache) return;
    lancConferidos++;
    if (cache.dias !== null && cache.dias !== l.dias) divergencias.push({ aba: 'Férias', linha: cache.linha, registro: l.codigo, campo: 'Dias', arquivo: String(cache.dias), calculado: String(l.dias) });
    if (cache.situacao && cache.situacao !== l.situacao) divergencias.push({ aba: 'Férias', linha: cache.linha, registro: l.codigo, campo: 'Situação', arquivo: cache.situacao, calculado: l.situacao });
  });
  const rotulos: Record<string, string> = { colaboradores: 'Colaboradores', deFerias: 'De férias na referência', agendadas: 'Férias agendadas', criticos: 'Status crítico', atencao: 'Status atenção', saldoAProgramar: 'Saldo a programar (dias)' };
  const kpis = payload.cache.kpis
    ? Object.entries(rotulos).map(([k, rotulo]) => {
        const arquivo = payload.cache.kpis![k] ?? null;
        const calculado = r.kpis[k as keyof typeof r.kpis];
        return { rotulo, arquivo: arquivo === null ? '—' : String(arquivo), calculado: String(calculado), ok: arquivo === null || arquivo === calculado };
      })
    : [];
  return {
    descricao: `Resultados recalculados pelo sistema na data em que o Excel salvou o arquivo (${formatDateBR(ref)}) e comparados com os valores gravados nas células de fórmula.`,
    referencia: ref,
    registrosConferidos: conferidos + lancConferidos,
    divergencias,
    indicadores: kpis,
    ok: divergencias.length === 0 && kpis.every((k) => k.ok),
  };
}

function resumoPlanoFerias(plano: PlanoFerias, payload: FeriasPayload) {
  const cfg = payload.config;
  const validos = plano.colaboradores.novos.length + plano.colaboradores.alterados.length + plano.colaboradores.iguais + plano.lancamentos.novos.length + plano.lancamentos.alterados.length + plano.lancamentos.iguais;
  const bloqueios: string[] = [];
  if (validos === 0 && !plano.config.aplicar) bloqueios.push('O arquivo não tem registros válidos para importar.');
  return {
    referencia: cfg
      ? cfg.referenciaModo === 'hoje'
        ? { modo: 'hoje' as const, data: null, descricao: `Dinâmica — dia atual (a planilha usa ${cfg.referenciaFormula ? `=${cfg.referenciaFormula.replace(/^=/, '')}` : 'TODAY()'})` }
        : { modo: 'fixa' as const, data: cfg.referenciaData, descricao: `Data fixa ${formatDateBR(cfg.referenciaData)}` }
      : null,
    contagens: { Colaboradores: plano.contagens.colaboradores, 'Lançamentos de férias': plano.contagens.lancamentos },
    configuracao: cfg ? { alterada: plano.config.alterada, aplicar: plano.config.aplicar, departamentosNovos: plano.config.departamentosNovos, parametros: cfg.parametros } : null,
    diferencas: plano.diferencas,
    problemas: ordenarProblemas(plano.problemas),
    conferencia: conferenciaFerias(payload),
    podeConfirmar: bloqueios.length === 0,
    bloqueios,
  };
}

function aplicarFerias(db: DB, user: AuthUser, payload: FeriasPayload, atualizarExistentes: boolean) {
  const plano = planoFerias(db, user.companyId, payload);
  const cid = user.companyId;
  db.prepare('INSERT OR IGNORE INTO ferias_config (company_id) VALUES (?)').run(cid);
  if (payload.config && plano.config.aplicar) {
    const cfgAtual = getConfig(db, cid);
    const primeiraVez = cfgAtual.atualizadoEm === null || cfgAtual.atualizadoPor === null;
    if (atualizarExistentes || primeiraVez) {
      const pc = payload.config;
      db.prepare(
        `UPDATE ferias_config SET referencia_modo = ?, referencia_data = ?, dias_direito = ?, limite_atencao = ?, limite_critico = ?, updated_at = datetime('now'), updated_by = ? WHERE company_id = ?`,
      ).run(pc.referenciaModo, pc.referenciaData, pc.parametros.diasDireito, pc.parametros.limiteAtencao, pc.parametros.limiteCritico, user.id, cid);
    }
    for (const d of payload.config.departamentos) ensureDepartamento(db, cid, d);
  }
  const insColab = db.prepare(
    'INSERT INTO ferias_colaboradores (company_id, codigo, nome, departamento, cargo, data_admissao, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const c of plano.colaboradores.novos) {
    ensureDepartamento(db, cid, c.departamento);
    insColab.run(cid, c.codigo, c.nome, c.departamento, c.cargo, c.dataAdmissao, user.id, user.id);
  }
  if (atualizarExistentes)
    for (const { id, dados: c } of plano.colaboradores.alterados) {
      ensureDepartamento(db, cid, c.departamento);
      db.prepare(`UPDATE ferias_colaboradores SET nome = ?, departamento = ?, cargo = ?, data_admissao = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ? AND company_id = ?`).run(
        c.nome,
        c.departamento,
        c.cargo,
        c.dataAdmissao,
        user.id,
        id,
        cid,
      );
    }
  const idPorCodigo = new Map(
    (db.prepare('SELECT id, codigo FROM ferias_colaboradores WHERE company_id = ?').all(cid) as { id: number; codigo: string }[]).map((r) => [r.codigo, r.id]),
  );
  const insLanc = db.prepare(
    'INSERT INTO ferias_lancamentos (company_id, colaborador_id, data_inicio, data_fim, aprovacao, observacoes, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (const l of plano.lancamentos.novos) insLanc.run(cid, idPorCodigo.get(l.codigo)!, l.dataInicio, l.dataFim, l.aprovacao, l.observacoes, user.id, user.id);
  if (atualizarExistentes)
    for (const { id, dados: l } of plano.lancamentos.alterados)
      db.prepare(`UPDATE ferias_lancamentos SET data_fim = ?, aprovacao = ?, observacoes = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ? AND company_id = ?`).run(
        l.dataFim,
        l.aprovacao,
        l.observacoes,
        user.id,
        id,
        cid,
      );
  return {
    competencia: null,
    resumo: {
      colaboradores: { novos: plano.colaboradores.novos.length, atualizados: atualizarExistentes ? plano.colaboradores.alterados.length : 0, iguais: plano.colaboradores.iguais },
      lancamentos: { novos: plano.lancamentos.novos.length, atualizados: atualizarExistentes ? plano.lancamentos.alterados.length : 0, iguais: plano.lancamentos.iguais },
      configuracaoAplicada: !!payload.config && plano.config.aplicar,
      ignorados: plano.problemas.filter((p) => p.tipo !== 'aviso').length,
    },
    destino: '/ferias',
  };
}

// ================================================================ custos

function mesmaTaxa(a: string, b: string) {
  return parseRate(a).minus(parseRate(b)).abs().lessThan('1e-15');
}

function planoCustos(db: DB, companyId: number, payload: CustosPayload, competencia: string | null) {
  const problemas = [...payload.problemas];
  const comp = competencia ? findCompetencia(db, companyId, competencia) : null;
  const existentes = comp ? loadLancamentos(db, companyId, comp.id) : [];
  const porMatricula = new Map(existentes.map((l) => [l.matricula, l]));
  const diferencas: Diferenca[] = [];
  const novos: CustosPayload['lancamentos'] = [];
  const alterados: { id: number; dados: CustosPayload['lancamentos'][number] }[] = [];
  let iguais = 0;
  for (const l of payload.lancamentos) {
    const atual = porMatricula.get(l.matricula);
    if (!atual) {
      novos.push(l);
      continue;
    }
    const campos: Diferenca['campos'] = [];
    for (const [k, rotulo] of [
      ['nome', 'Nome'],
      ['setor', 'Setor'],
      ['cargo', 'Cargo'],
    ] as const)
      if (atual[k] !== l[k]) campos.push({ campo: k, rotulo, atual: atual[k] || '—', novo: l[k] || '—' });
    for (const k of CAMPOS_VALOR) if (!new D(atual[k]).equals(new D(l[k]))) campos.push({ campo: k, rotulo: ROTULO_VALOR[k], atual: formatBRL(atual[k]), novo: formatBRL(l[k]) });
    if (campos.length) {
      alterados.push({ id: atual.id, dados: l });
      diferencas.push({ tipo: 'Lançamento de custo', chave: l.matricula, descricao: `${l.matricula} · ${l.nome}`, linha: l.linha, campos });
    } else iguais++;
  }
  const noArquivo = new Set(payload.lancamentos.map((l) => l.matricula));

  // Premissas: as do arquivo; se ausentes, mantém as da competência existente ou usa as do exemplo.
  const premissasArquivo = payload.premissas;
  const premissasFinais: Premissas = premissasArquivo ?? comp?.premissas ?? PREMISSAS_EXEMPLO;
  let premissasAlteradas = false;
  if (comp && premissasArquivo) {
    const campos = PREMISSAS_CAMPOS.filter((p) => !mesmaTaxa(comp.premissas[p.chave], premissasArquivo[p.chave])).map((p) => ({
      campo: p.chave,
      rotulo: p.rotulo,
      atual: formatRate(comp.premissas[p.chave]),
      novo: formatRate(premissasArquivo[p.chave]),
    }));
    if (campos.length) {
      premissasAlteradas = true;
      diferencas.unshift({ tipo: 'Premissas', chave: 'premissas', descricao: `Premissas de ${formatCompetencia(competencia)}`, linha: null, campos });
    }
  }

  const contagem: ContagemRegistros = {
    noArquivo: payload.lancamentos.length,
    novos: novos.length,
    iguais,
    alterados: alterados.length,
    conflitos: payload.problemas.filter((p) => p.tipo === 'conflito').length,
    erros: payload.problemas.filter((p) => p.tipo === 'erro' && p.aba !== 'Premissas').length,
    naBaseForaDoArquivo: existentes.filter((l) => !noArquivo.has(l.matricula)).length,
  };
  return { problemas, comp, novos, alterados, iguais, diferencas, contagem, premissasFinais, premissasAlteradas };
}

function conferenciaCustos(payload: CustosPayload, premissas: Premissas) {
  const calc = calcularCompetencia(payload.lancamentos, premissas);
  const r2 = (v: string | number | null) => (v === null ? null : new D(String(v)).toDecimalPlaces(2).toFixed(2));
  const itens: { rotulo: string; arquivo: string; calculado: string; ok: boolean }[] = [];
  const add = (rotulo: string, arquivo: number | null, calculado: string, moeda = true) => {
    if (arquivo === null) return;
    const a = moeda ? r2(arquivo)! : String(arquivo);
    const c = moeda ? r2(calculado)! : calculado;
    itens.push({ rotulo, arquivo: moeda ? formatBRL(a) : a, calculado: moeda ? formatBRL(c) : c, ok: a === c });
  };
  const d = payload.cache.dashboard;
  if (d) {
    add('Dashboard · Colaboradores', d.colaboradores, String(calc.dashboard.colaboradores), false);
    add('Dashboard · Custo total do mês', d.custoTotal, calc.dashboard.custoTotal);
    add('Dashboard · Custo médio por colaborador', d.custoMedio, calc.dashboard.custoMedio);
    add('Dashboard · Total de benefícios', d.totalBeneficios, calc.dashboard.totalBeneficios);
  }
  const t = payload.cache.totalGeral;
  if (t) {
    add('TOTAL GERAL · Total de proventos', t.totalProventos, calc.total.totalProventos);
    add('TOTAL GERAL · Encargos e provisões', t.totalEncargos, calc.total.encargosProvisoes);
    add('TOTAL GERAL · Total de benefícios', t.totalBeneficios, calc.total.totalBeneficios);
    add('TOTAL GERAL · Custo total', t.custoTotal, calc.total.custoTotal);
  }
  const divergencias: { aba: string; linha: number; registro: string; campo: string; arquivo: string; calculado: string }[] = [];
  let conferidos = 0;
  for (const l of calc.lancamentos) {
    const cache = payload.cache.linhas[l.matricula];
    if (!cache || cache.custoTotal === null) continue;
    conferidos++;
    if (r2(cache.custoTotal) !== r2(l.calculo.custoTotal))
      divergencias.push({ aba: 'Colaboradores', linha: cache.linha, registro: l.matricula, campo: 'Custo total', arquivo: formatBRL(r2(cache.custoTotal)), calculado: formatBRL(r2(l.calculo.custoTotal)) });
  }
  itens.push({ rotulo: 'Soma dos setores = soma dos custos individuais', arquivo: '—', calculado: `${formatBRL(r2(calc.conferencia.somaSetores))} = ${formatBRL(r2(calc.conferencia.somaIndividuais))}`, ok: calc.conferencia.ok });
  return {
    descricao: 'Resultados recalculados pelo sistema com as premissas do arquivo e comparados, na precisão exibida (centavos), com os valores gravados nas células de fórmula.',
    registrosConferidos: conferidos,
    divergencias,
    indicadores: itens,
    ok: divergencias.length === 0 && itens.every((i) => i.ok),
  };
}

function previaCustos(db: DB, companyId: number, payload: CustosPayload, competenciaEscolhida?: string) {
  const unicas = [...new Set(payload.competenciasEncontradas.map((c) => c.competencia))];
  const sugerida = unicas.length === 1 ? unicas[0] : null;
  const competencia = competenciaEscolhida && isValidCompetencia(competenciaEscolhida) ? competenciaEscolhida : sugerida;
  const plano = planoCustos(db, companyId, payload, competencia);
  const bloqueios: string[] = [];
  if (!competencia)
    bloqueios.push(
      unicas.length > 1
        ? `O arquivo indica mais de uma competência (${unicas.map(formatCompetencia).join(', ')}). Escolha a competência antes de gravar.`
        : 'O arquivo não informa a competência. Escolha o mês e o ano antes de gravar.',
    );
  if (payload.lancamentos.length === 0) bloqueios.push('O arquivo não tem lançamentos válidos para importar.');
  const premissasOrigem = payload.premissas ? 'Aba Premissas do arquivo' : plano.comp ? 'Premissas atuais da competência (o arquivo não trouxe a aba Premissas completa)' : ORIGEM_EXEMPLO;
  return {
    competencia: {
      escolhida: competencia,
      sugerida,
      encontradas: payload.competenciasEncontradas,
      ambigua: unicas.length > 1,
      existe: !!plano.comp,
      precisaConfirmar: true,
    },
    premissas: { valores: plano.premissasFinais, origem: premissasOrigem, alteradas: plano.premissasAlteradas },
    contagens: { 'Lançamentos de custo': plano.contagem },
    diferencas: plano.diferencas,
    problemas: ordenarProblemas(plano.problemas),
    conferencia: conferenciaCustos(payload, payload.premissas ?? plano.premissasFinais),
    podeConfirmar: bloqueios.length === 0,
    bloqueios,
  };
}

function aplicarCustos(db: DB, user: AuthUser, payload: CustosPayload, competencia: string, atualizarExistentes: boolean, arquivoNome: string) {
  const plano = planoCustos(db, user.companyId, payload, competencia);
  const cid = user.companyId;
  let compId = plano.comp?.id;
  const origemArquivo = `Importadas do arquivo ${arquivoNome} por ${user.name}`;
  if (!compId) {
    const p = plano.premissasFinais;
    const r = db
      .prepare(
        `INSERT INTO custos_competencias (company_id, competencia, inss_rat_terceiros, fgts, provisao_13, provisao_ferias, encargos_provisoes, premissas_origem, created_by, premissas_updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(cid, competencia, p.inssRatTerceiros, p.fgts, p.provisao13, p.provisaoFerias, p.encargosProvisoes, payload.premissas ? origemArquivo : ORIGEM_EXEMPLO, user.id, user.id);
    compId = Number(r.lastInsertRowid);
    audit(db, { companyId: cid, userId: user.id, modulo: 'custos', acao: 'importar', entidade: 'premissas', entidadeId: competencia, detalhes: { depois: p, origem: arquivoNome } });
  } else if (plano.premissasAlteradas && atualizarExistentes && payload.premissas) {
    const p = payload.premissas;
    db.prepare(
      `UPDATE custos_competencias SET ${PREMISSAS_CAMPOS.map((x) => `${PREMISSAS_COLUNAS[x.chave]} = ?`).join(', ')}, premissas_origem = ?, premissas_conferidas = 0,
       premissas_updated_at = datetime('now'), premissas_updated_by = ? WHERE id = ? AND company_id = ?`,
    ).run(...PREMISSAS_CAMPOS.map((x) => p[x.chave]), origemArquivo, user.id, compId, cid);
    audit(db, { companyId: cid, userId: user.id, modulo: 'custos', acao: 'importar', entidade: 'premissas', entidadeId: competencia, detalhes: { antes: plano.comp!.premissas, depois: p, origem: arquivoNome } });
  }
  for (const l of plano.novos) insertLancamento(db, user, compId, l);
  if (atualizarExistentes)
    for (const { id, dados: l } of plano.alterados)
      db.prepare(
        `UPDATE custos_lancamentos SET nome = ?, setor = ?, cargo = ?, ${CAMPOS_VALOR.map((k) => `${CUSTOS_COLUNAS[k]} = ?`).join(', ')}, updated_at = datetime('now'), updated_by = ?
         WHERE id = ? AND company_id = ?`,
      ).run(l.nome, l.setor, l.cargo, ...CAMPOS_VALOR.map((k) => l[k]), user.id, id, cid);
  return {
    competencia,
    resumo: {
      lancamentos: { novos: plano.novos.length, atualizados: atualizarExistentes ? plano.alterados.length : 0, iguais: plano.iguais },
      premissasAtualizadas: !plano.comp || (plano.premissasAlteradas && atualizarExistentes && !!payload.premissas),
      ignorados: plano.problemas.filter((p) => p.tipo !== 'aviso').length,
    },
    destino: `/custos?competencia=${competencia}`,
  };
}

// ================================================================ confirmação

export function confirmarImportacao(db: DB, user: AuthUser, id: string, opcoes: { competencia?: unknown; atualizarExistentes?: unknown }) {
  const row = carregarPrevia(db, user, id);
  const payload = JSON.parse(row.payload) as ImportPayload;
  const atualizar = opcoes.atualizarExistentes !== false;
  if (payload.modulo === 'custos' && !isValidCompetencia(opcoes.competencia))
    throw new ImportError(400, 'Confirme a competência (mês/ano) antes de gravar.');
  // Tudo em uma transação: qualquer falha desfaz a importação inteira.
  return transaction(db, () => {
    const out =
      payload.modulo === 'ferias'
        ? aplicarFerias(db, user, payload, atualizar)
        : aplicarCustos(db, user, payload, opcoes.competencia as string, atualizar, row.arquivo_nome);
    const imp = db
      .prepare('INSERT INTO importacoes (company_id, user_id, modulo, arquivo_nome, arquivo_hash, competencia, resumo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(user.companyId, user.id, row.modulo, row.arquivo_nome, row.arquivo_hash, out.competencia, JSON.stringify(out.resumo));
    audit(db, {
      companyId: user.companyId,
      userId: user.id,
      modulo: row.modulo,
      acao: 'importar',
      entidade: 'arquivo',
      entidadeId: Number(imp.lastInsertRowid),
      detalhes: { arquivo: row.arquivo_nome, competencia: out.competencia, resumo: out.resumo },
    });
    db.prepare('DELETE FROM import_previews WHERE id = ?').run(id);
    return { modulo: row.modulo, ...out };
  });
}

export function historicoImportacoes(db: DB, user: AuthUser, modulo?: string) {
  const modulos = (['ferias', 'custos'] as const).filter((m) => user.perms[m] && (!modulo || modulo === m));
  if (!modulos.length) return [];
  return (
    db
      .prepare(
        `SELECT i.id, i.modulo, i.arquivo_nome, i.competencia, i.resumo, i.created_at, u.name AS usuario FROM importacoes i JOIN users u ON u.id = i.user_id
         WHERE i.company_id = ? AND i.modulo IN (${modulos.map(() => '?').join(',')}) ORDER BY i.id DESC LIMIT 50`,
      )
      .all(user.companyId, ...modulos) as Record<string, unknown>[]
  ).map((r) => ({ ...r, resumo: JSON.parse(String(r.resumo)) }));
}
