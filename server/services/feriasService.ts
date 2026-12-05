import { type DB, audit, transaction } from '../db';
import type { AuthUser } from '../auth';
import { isValidISODate, todayIn } from '../../shared/dates';
import {
  PARAMETROS_PADRAO,
  type Aprovacao,
  type ColaboradorFerias,
  type ErroCampo,
  type FeriasDataset,
  type FeriasParametros,
  type LancamentoFerias,
  validarColaborador,
  validarLancamento,
  validarParametros,
} from '../../shared/ferias/engine';

export class ValidationError extends Error {
  constructor(public erros: ErroCampo[], message = 'Confira os campos destacados.') {
    super(message);
  }
}
export class NotFoundError extends Error {}

export interface FeriasConfigView {
  referenciaModo: 'hoje' | 'fixa';
  referenciaData: string | null;
  parametros: FeriasParametros;
  departamentos: string[];
  atualizadoEm: string | null;
  atualizadoPor: string | null;
}

interface ConfigRow {
  referencia_modo: 'hoje' | 'fixa';
  referencia_data: string | null;
  dias_direito: number;
  limite_atencao: number;
  limite_critico: number;
  updated_at: string;
  updated_by_name: string | null;
}

export function getConfig(db: DB, companyId: number): FeriasConfigView {
  const row = db
    .prepare(
      `SELECT c.*, u.name AS updated_by_name FROM ferias_config c LEFT JOIN users u ON u.id = c.updated_by WHERE c.company_id = ?`,
    )
    .get(companyId) as ConfigRow | undefined;
  const departamentos = (
    db.prepare('SELECT nome FROM ferias_departamentos WHERE company_id = ? ORDER BY ordem, id').all(companyId) as { nome: string }[]
  ).map((d) => d.nome);
  if (!row) {
    return { referenciaModo: 'hoje', referenciaData: null, parametros: { ...PARAMETROS_PADRAO }, departamentos, atualizadoEm: null, atualizadoPor: null };
  }
  return {
    referenciaModo: row.referencia_modo,
    referenciaData: row.referencia_data,
    parametros: { diasDireito: row.dias_direito, limiteAtencao: row.limite_atencao, limiteCritico: row.limite_critico },
    departamentos,
    atualizadoEm: row.updated_at,
    atualizadoPor: row.updated_by_name,
  };
}

function ensureConfigRow(db: DB, companyId: number) {
  db.prepare('INSERT OR IGNORE INTO ferias_config (company_id) VALUES (?)').run(companyId);
}

export function ensureDepartamento(db: DB, companyId: number, nome: string) {
  const n = nome.trim();
  if (!n) return;
  const max = db.prepare('SELECT COALESCE(MAX(ordem), 0) AS m FROM ferias_departamentos WHERE company_id = ?').get(companyId) as { m: number };
  db.prepare('INSERT OR IGNORE INTO ferias_departamentos (company_id, nome, ordem) VALUES (?, ?, ?)').run(companyId, n, max.m + 1);
}

export interface Referencia {
  data: string;
  origem: 'hoje' | 'fixa' | 'consulta';
  hoje: string;
}

/** Data de referência: consulta pontual (?ref=) > data fixa da configuração > dia atual no fuso da empresa. */
export function resolverReferencia(db: DB, user: AuthUser, consulta?: unknown): Referencia {
  const hoje = todayIn(user.timezone);
  if (typeof consulta === 'string' && consulta) {
    if (!isValidISODate(consulta)) throw new ValidationError([{ campo: 'ref', mensagem: 'Data de referência inválida.' }]);
    return { data: consulta, origem: consulta === hoje ? 'hoje' : 'consulta', hoje };
  }
  const cfg = getConfig(db, user.companyId);
  if (cfg.referenciaModo === 'fixa' && cfg.referenciaData) return { data: cfg.referenciaData, origem: 'fixa', hoje };
  return { data: hoje, origem: 'hoje', hoje };
}

interface ColabRow {
  id: number;
  codigo: string;
  nome: string;
  departamento: string;
  cargo: string;
  data_admissao: string;
}
interface LancRow {
  id: number;
  colaborador_id: number;
  data_inicio: string;
  data_fim: string;
  aprovacao: Aprovacao;
  observacoes: string;
}

const mapColab = (r: ColabRow): ColaboradorFerias => ({
  id: r.id,
  codigo: r.codigo,
  nome: r.nome,
  departamento: r.departamento,
  cargo: r.cargo,
  dataAdmissao: r.data_admissao,
});
const mapLanc = (r: LancRow): LancamentoFerias => ({
  id: r.id,
  colaboradorId: r.colaborador_id,
  dataInicio: r.data_inicio,
  dataFim: r.data_fim,
  aprovacao: r.aprovacao,
  observacoes: r.observacoes,
});

export function loadDataset(db: DB, companyId: number): FeriasDataset {
  const cfg = getConfig(db, companyId);
  const colaboradores = (db.prepare('SELECT * FROM ferias_colaboradores WHERE company_id = ? ORDER BY id').all(companyId) as unknown as ColabRow[]).map(mapColab);
  const lancamentos = (db.prepare('SELECT * FROM ferias_lancamentos WHERE company_id = ? ORDER BY id').all(companyId) as unknown as LancRow[]).map(mapLanc);
  return { parametros: cfg.parametros, departamentos: cfg.departamentos, colaboradores, lancamentos };
}

// ---------------------------------------------------------------- colaboradores

export interface ColaboradorInput {
  codigo: string;
  nome: string;
  departamento: string;
  cargo: string;
  dataAdmissao: string;
}

function cleanColab(body: Record<string, unknown>): ColaboradorInput {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return { codigo: s(body.codigo), nome: s(body.nome), departamento: s(body.departamento), cargo: s(body.cargo), dataAdmissao: s(body.dataAdmissao) };
}

export function getColaborador(db: DB, companyId: number, id: number): ColaboradorFerias {
  const row = db.prepare('SELECT * FROM ferias_colaboradores WHERE id = ? AND company_id = ?').get(id, companyId) as ColabRow | undefined;
  if (!row) throw new NotFoundError('Colaborador não encontrado.');
  return mapColab(row);
}

export function createColaborador(db: DB, user: AuthUser, body: Record<string, unknown>): ColaboradorFerias {
  const input = cleanColab(body);
  const erros = validarColaborador(input);
  const dup = db.prepare('SELECT id FROM ferias_colaboradores WHERE company_id = ? AND codigo = ?').get(user.companyId, input.codigo);
  if (dup) erros.push({ campo: 'codigo', mensagem: `Já existe um colaborador com o ID ${input.codigo}.` });
  if (erros.length) throw new ValidationError(erros);
  return transaction(db, () => {
    ensureConfigRow(db, user.companyId);
    ensureDepartamento(db, user.companyId, input.departamento);
    const r = db
      .prepare(
        'INSERT INTO ferias_colaboradores (company_id, codigo, nome, departamento, cargo, data_admissao, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(user.companyId, input.codigo, input.nome, input.departamento, input.cargo, input.dataAdmissao, user.id, user.id);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'criar', entidade: 'colaborador', entidadeId: input.codigo });
    return getColaborador(db, user.companyId, Number(r.lastInsertRowid));
  });
}

export function updateColaborador(db: DB, user: AuthUser, id: number, body: Record<string, unknown>): ColaboradorFerias {
  const atual = getColaborador(db, user.companyId, id);
  const input = cleanColab({ ...atual, ...body });
  const erros = validarColaborador(input);
  const dup = db.prepare('SELECT id FROM ferias_colaboradores WHERE company_id = ? AND codigo = ? AND id <> ?').get(user.companyId, input.codigo, id);
  if (dup) erros.push({ campo: 'codigo', mensagem: `Já existe um colaborador com o ID ${input.codigo}.` });
  if (erros.length) throw new ValidationError(erros);
  return transaction(db, () => {
    ensureDepartamento(db, user.companyId, input.departamento);
    db.prepare(
      `UPDATE ferias_colaboradores SET codigo = ?, nome = ?, departamento = ?, cargo = ?, data_admissao = ?, updated_at = datetime('now'), updated_by = ?
       WHERE id = ? AND company_id = ?`,
    ).run(input.codigo, input.nome, input.departamento, input.cargo, input.dataAdmissao, user.id, id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'alterar', entidade: 'colaborador', entidadeId: input.codigo });
    return getColaborador(db, user.companyId, id);
  });
}

export function deleteColaborador(db: DB, user: AuthUser, id: number) {
  const atual = getColaborador(db, user.companyId, id);
  transaction(db, () => {
    db.prepare('DELETE FROM ferias_lancamentos WHERE colaborador_id = ? AND company_id = ?').run(id, user.companyId);
    db.prepare('DELETE FROM ferias_colaboradores WHERE id = ? AND company_id = ?').run(id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'excluir', entidade: 'colaborador', entidadeId: atual.codigo });
  });
}

// ---------------------------------------------------------------- lançamentos

export interface LancamentoInput {
  colaboradorId: number;
  dataInicio: string;
  dataFim: string;
  aprovacao: Aprovacao;
  observacoes: string;
}

function cleanLanc(body: Record<string, unknown>): LancamentoInput {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  return {
    colaboradorId: Number(body.colaboradorId),
    dataInicio: s(body.dataInicio),
    dataFim: s(body.dataFim),
    aprovacao: s(body.aprovacao) as Aprovacao,
    observacoes: typeof body.observacoes === 'string' ? body.observacoes.trim().slice(0, 500) : '',
  };
}

export function getLancamento(db: DB, companyId: number, id: number): LancamentoFerias {
  const row = db.prepare('SELECT * FROM ferias_lancamentos WHERE id = ? AND company_id = ?').get(id, companyId) as LancRow | undefined;
  if (!row) throw new NotFoundError('Lançamento não encontrado.');
  return mapLanc(row);
}

function validarLancInput(db: DB, companyId: number, input: LancamentoInput): ErroCampo[] {
  const erros = validarLancamento(input);
  const colab = Number.isInteger(input.colaboradorId)
    ? db.prepare('SELECT id FROM ferias_colaboradores WHERE id = ? AND company_id = ?').get(input.colaboradorId, companyId)
    : undefined;
  if (!colab) erros.unshift({ campo: 'colaboradorId', mensagem: 'Escolha um colaborador cadastrado.' });
  return erros;
}

export function createLancamento(db: DB, user: AuthUser, body: Record<string, unknown>): LancamentoFerias {
  const input = cleanLanc(body);
  const erros = validarLancInput(db, user.companyId, input);
  if (erros.length) throw new ValidationError(erros);
  return transaction(db, () => {
    const r = db
      .prepare(
        'INSERT INTO ferias_lancamentos (company_id, colaborador_id, data_inicio, data_fim, aprovacao, observacoes, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(user.companyId, input.colaboradorId, input.dataInicio, input.dataFim, input.aprovacao, input.observacoes, user.id, user.id);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'criar', entidade: 'lancamento', entidadeId: Number(r.lastInsertRowid) });
    return getLancamento(db, user.companyId, Number(r.lastInsertRowid));
  });
}

export function updateLancamento(db: DB, user: AuthUser, id: number, body: Record<string, unknown>): LancamentoFerias {
  const atual = getLancamento(db, user.companyId, id);
  const input = cleanLanc({ ...atual, ...body });
  const erros = validarLancInput(db, user.companyId, input);
  if (erros.length) throw new ValidationError(erros);
  return transaction(db, () => {
    db.prepare(
      `UPDATE ferias_lancamentos SET colaborador_id = ?, data_inicio = ?, data_fim = ?, aprovacao = ?, observacoes = ?, updated_at = datetime('now'), updated_by = ?
       WHERE id = ? AND company_id = ?`,
    ).run(input.colaboradorId, input.dataInicio, input.dataFim, input.aprovacao, input.observacoes, user.id, id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'alterar', entidade: 'lancamento', entidadeId: id });
    return getLancamento(db, user.companyId, id);
  });
}

export function deleteLancamento(db: DB, user: AuthUser, id: number) {
  getLancamento(db, user.companyId, id);
  transaction(db, () => {
    db.prepare('DELETE FROM ferias_lancamentos WHERE id = ? AND company_id = ?').run(id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'ferias', acao: 'excluir', entidade: 'lancamento', entidadeId: id });
  });
}

// ---------------------------------------------------------------- configuração

export function updateConfig(db: DB, user: AuthUser, body: Record<string, unknown>): FeriasConfigView {
  const atual = getConfig(db, user.companyId);
  const parametros = {
    diasDireito: body.diasDireito === undefined ? atual.parametros.diasDireito : Number(body.diasDireito),
    limiteAtencao: body.limiteAtencao === undefined ? atual.parametros.limiteAtencao : Number(body.limiteAtencao),
    limiteCritico: body.limiteCritico === undefined ? atual.parametros.limiteCritico : Number(body.limiteCritico),
  };
  const erros = validarParametros(parametros);
  const modo = body.referenciaModo === undefined ? atual.referenciaModo : body.referenciaModo;
  if (modo !== 'hoje' && modo !== 'fixa') erros.push({ campo: 'referenciaModo', mensagem: 'Escolha "Dia atual" ou "Data fixa".' });
  const data = modo === 'fixa' ? (body.referenciaData ?? atual.referenciaData) : null;
  if (modo === 'fixa' && !isValidISODate(data)) erros.push({ campo: 'referenciaData', mensagem: 'Informe a data de referência (dd/mm/aaaa).' });
  let departamentos: string[] | null = null;
  if (Array.isArray(body.departamentos)) {
    departamentos = [];
    for (const d of body.departamentos) {
      const n = typeof d === 'string' ? d.trim() : '';
      if (n && !departamentos.some((x) => x.toLowerCase() === n.toLowerCase())) departamentos.push(n);
    }
    const emUso = (
      db.prepare('SELECT DISTINCT departamento FROM ferias_colaboradores WHERE company_id = ?').all(user.companyId) as { departamento: string }[]
    ).map((r) => r.departamento);
    const removidosEmUso = emUso.filter((d) => !departamentos!.includes(d));
    if (removidosEmUso.length)
      erros.push({ campo: 'departamentos', mensagem: `Não é possível remover departamentos em uso: ${removidosEmUso.join(', ')}.` });
  }
  if (erros.length) throw new ValidationError(erros);

  transaction(db, () => {
    ensureConfigRow(db, user.companyId);
    db.prepare(
      `UPDATE ferias_config SET referencia_modo = ?, referencia_data = ?, dias_direito = ?, limite_atencao = ?, limite_critico = ?, updated_at = datetime('now'), updated_by = ?
       WHERE company_id = ?`,
    ).run(modo as string, data as string | null, parametros.diasDireito, parametros.limiteAtencao, parametros.limiteCritico, user.id, user.companyId);
    if (departamentos) {
      db.prepare('DELETE FROM ferias_departamentos WHERE company_id = ?').run(user.companyId);
      const ins = db.prepare('INSERT INTO ferias_departamentos (company_id, nome, ordem) VALUES (?, ?, ?)');
      departamentos.forEach((d, i) => ins.run(user.companyId, d, i + 1));
    }
    audit(db, {
      companyId: user.companyId,
      userId: user.id,
      modulo: 'ferias',
      acao: 'alterar',
      entidade: 'configuracao',
      detalhes: { antes: { ...atual.parametros, referenciaModo: atual.referenciaModo, referenciaData: atual.referenciaData }, depois: { ...parametros, referenciaModo: modo, referenciaData: data } },
    });
  });
  return getConfig(db, user.companyId);
}
