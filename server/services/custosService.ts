import { type DB, audit, transaction } from '../db';
import type { AuthUser } from '../auth';
import { NotFoundError, ValidationError } from './feriasService';
import { isValidCompetencia } from '../../shared/format';
import {
  CAMPOS_VALOR,
  PREMISSAS_CAMPOS,
  PREMISSAS_EXEMPLO,
  type CampoValor,
  type LancamentoCusto,
  type Premissas,
  calcularCompetencia,
  memoriaCalculo,
  normalizarValores,
  calcularCusto,
  serializarCusto,
  validarLancamentoCusto,
  validarPremissas,
} from '../../shared/custos/engine';

export const ORIGEM_EXEMPLO = 'Exemplo fictício da planilha modelo — confira com a contabilidade antes de usar';

const COL: Record<CampoValor, string> = {
  salarioBase: 'salario_base',
  horasExtras: 'horas_extras',
  comissoes: 'comissoes',
  valeRefeicao: 'vale_refeicao',
  valeTransporte: 'vale_transporte',
  planoSaude: 'plano_saude',
  seguroVida: 'seguro_vida',
  cestaBasica: 'cesta_basica',
  outrosBeneficios: 'outros_beneficios',
};
const PCOL: Record<keyof Premissas, string> = {
  inssRatTerceiros: 'inss_rat_terceiros',
  fgts: 'fgts',
  provisao13: 'provisao_13',
  provisaoFerias: 'provisao_ferias',
  encargosProvisoes: 'encargos_provisoes',
};

interface CompRow {
  id: number;
  competencia: string;
  inss_rat_terceiros: string;
  fgts: string;
  provisao_13: string;
  provisao_ferias: string;
  encargos_provisoes: string;
  premissas_origem: string;
  premissas_conferidas: number;
  premissas_updated_at: string;
  premissas_updated_by_name: string | null;
}

export interface LancamentoCustoDb extends LancamentoCusto {
  id: number;
}

export interface CompetenciaView {
  id: number;
  competencia: string;
  premissas: Premissas;
  premissasOrigem: string;
  premissasConferidas: boolean;
  premissasAtualizadasEm: string;
  premissasAtualizadasPor: string | null;
}

const mapComp = (r: CompRow): CompetenciaView => ({
  id: r.id,
  competencia: r.competencia,
  premissas: {
    inssRatTerceiros: r.inss_rat_terceiros,
    fgts: r.fgts,
    provisao13: r.provisao_13,
    provisaoFerias: r.provisao_ferias,
    encargosProvisoes: r.encargos_provisoes,
  },
  premissasOrigem: r.premissas_origem,
  premissasConferidas: !!r.premissas_conferidas,
  premissasAtualizadasEm: r.premissas_updated_at,
  premissasAtualizadasPor: r.premissas_updated_by_name,
});

function mapLanc(r: Record<string, unknown>): LancamentoCustoDb {
  const out: Record<string, unknown> = { id: r.id, matricula: r.matricula, nome: r.nome, setor: r.setor, cargo: r.cargo };
  for (const k of CAMPOS_VALOR) out[k] = r[COL[k]];
  return out as unknown as LancamentoCustoDb;
}

export function findCompetencia(db: DB, companyId: number, comp: string): CompetenciaView | null {
  const r = db
    .prepare(
      `SELECT c.*, u.name AS premissas_updated_by_name FROM custos_competencias c LEFT JOIN users u ON u.id = c.premissas_updated_by
       WHERE c.company_id = ? AND c.competencia = ?`,
    )
    .get(companyId, comp) as CompRow | undefined;
  return r ? mapComp(r) : null;
}

export function getCompetencia(db: DB, companyId: number, comp: string): CompetenciaView {
  if (!isValidCompetencia(comp)) throw new ValidationError([{ campo: 'competencia', mensagem: 'Competência inválida (use mês/ano).' }]);
  const c = findCompetencia(db, companyId, comp);
  if (!c) throw new NotFoundError(`Competência ${comp} não encontrada.`);
  return c;
}

export function loadLancamentos(db: DB, companyId: number, competenciaId: number): LancamentoCustoDb[] {
  return (db.prepare('SELECT * FROM custos_lancamentos WHERE company_id = ? AND competencia_id = ? ORDER BY id').all(companyId, competenciaId) as Record<string, unknown>[]).map(
    mapLanc,
  );
}

export function listCompetencias(db: DB, companyId: number) {
  const rows = db.prepare('SELECT competencia FROM custos_competencias WHERE company_id = ? ORDER BY competencia DESC').all(companyId) as { competencia: string }[];
  return rows.map(({ competencia }) => {
    const c = findCompetencia(db, companyId, competencia)!;
    const calc = calcularCompetencia(loadLancamentos(db, companyId, c.id), c.premissas);
    return { competencia, colaboradores: calc.dashboard.colaboradores, custoTotal: calc.dashboard.custoTotal, premissasConferidas: c.premissasConferidas };
  });
}

/** Dados completos e calculados de uma competência (dashboard, resumo por setor, lista). */
export function competenciaCompleta(db: DB, companyId: number, comp: string) {
  const c = getCompetencia(db, companyId, comp);
  const lancamentos = loadLancamentos(db, companyId, c.id);
  return { ...c, ...calcularCompetencia(lancamentos, c.premissas) };
}

export function createCompetencia(db: DB, user: AuthUser, body: Record<string, unknown>): CompetenciaView {
  const comp = typeof body.competencia === 'string' ? body.competencia : '';
  if (!isValidCompetencia(comp)) throw new ValidationError([{ campo: 'competencia', mensagem: 'Informe mês e ano da competência.' }]);
  if (findCompetencia(db, user.companyId, comp)) throw new ValidationError([{ campo: 'competencia', mensagem: 'Essa competência já existe.' }]);
  const origemComp = typeof body.copiarDe === 'string' && body.copiarDe ? getCompetencia(db, user.companyId, body.copiarDe) : null;
  const premissas = origemComp?.premissas ?? PREMISSAS_EXEMPLO;
  const origem = origemComp ? `Copiadas de ${origemComp.competencia}: ${origemComp.premissasOrigem}` : ORIGEM_EXEMPLO;
  return transaction(db, () => {
    const r = db
      .prepare(
        `INSERT INTO custos_competencias (company_id, competencia, inss_rat_terceiros, fgts, provisao_13, provisao_ferias, encargos_provisoes, premissas_origem, premissas_conferidas, created_by, premissas_updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.companyId,
        comp,
        premissas.inssRatTerceiros,
        premissas.fgts,
        premissas.provisao13,
        premissas.provisaoFerias,
        premissas.encargosProvisoes,
        origem,
        origemComp?.premissasConferidas ? 1 : 0,
        user.id,
        user.id,
      );
    const id = Number(r.lastInsertRowid);
    let copiados = 0;
    if (origemComp && body.copiarLancamentos !== false) {
      for (const l of loadLancamentos(db, user.companyId, origemComp.id)) {
        insertLancamento(db, user, id, l);
        copiados++;
      }
    }
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'custos', acao: 'criar', entidade: 'competencia', entidadeId: comp, detalhes: { copiadaDe: origemComp?.competencia ?? null, lancamentosCopiados: copiados } });
    return getCompetencia(db, user.companyId, comp);
  });
}

export function deleteCompetencia(db: DB, user: AuthUser, comp: string) {
  const c = getCompetencia(db, user.companyId, comp);
  transaction(db, () => {
    db.prepare('DELETE FROM custos_lancamentos WHERE competencia_id = ? AND company_id = ?').run(c.id, user.companyId);
    db.prepare('DELETE FROM custos_competencias WHERE id = ? AND company_id = ?').run(c.id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'custos', acao: 'excluir', entidade: 'competencia', entidadeId: comp });
  });
}

export function updatePremissas(db: DB, user: AuthUser, comp: string, body: Record<string, unknown>): CompetenciaView {
  const c = getCompetencia(db, user.companyId, comp);
  const novas = { ...c.premissas } as Premissas;
  for (const campo of PREMISSAS_CAMPOS) {
    const v = body[campo.chave];
    if (typeof v === 'string' && v.trim()) novas[campo.chave] = v.trim().replace(/\s+/g, '');
  }
  const erros = validarPremissas(novas);
  if (erros.length) throw new ValidationError(erros);
  const conferidas = body.conferidas === undefined ? c.premissasConferidas : !!body.conferidas;
  const mudou = PREMISSAS_CAMPOS.some((p) => novas[p.chave] !== c.premissas[p.chave]);
  const origem = mudou ? `Editadas por ${user.name}` : c.premissasOrigem;
  return transaction(db, () => {
    db.prepare(
      `UPDATE custos_competencias SET ${PREMISSAS_CAMPOS.map((p) => `${PCOL[p.chave]} = ?`).join(', ')}, premissas_origem = ?, premissas_conferidas = ?,
       premissas_updated_at = datetime('now'), premissas_updated_by = ? WHERE id = ? AND company_id = ?`,
    ).run(...PREMISSAS_CAMPOS.map((p) => novas[p.chave]), origem, conferidas ? 1 : 0, user.id, c.id, user.companyId);
    audit(db, {
      companyId: user.companyId,
      userId: user.id,
      modulo: 'custos',
      acao: 'alterar',
      entidade: 'premissas',
      entidadeId: comp,
      detalhes: { antes: c.premissas, depois: novas, conferidas },
    });
    return getCompetencia(db, user.companyId, comp);
  });
}

// ---------------------------------------------------------------- lançamentos mensais

function cleanLanc(body: Record<string, unknown>) {
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
  const base = { matricula: s(body.matricula), nome: s(body.nome), setor: s(body.setor), cargo: s(body.cargo) };
  const valores: Record<string, unknown> = {};
  for (const k of CAMPOS_VALOR) valores[k] = body[k] === undefined || body[k] === null ? '' : s(body[k]);
  return { ...base, valores };
}

function insertLancamento(db: DB, user: AuthUser, competenciaId: number, l: Omit<LancamentoCusto, 'id'>): number {
  const cols = ['company_id', 'competencia_id', 'matricula', 'nome', 'setor', 'cargo', ...CAMPOS_VALOR.map((k) => COL[k]), 'created_by', 'updated_by'];
  const r = db
    .prepare(`INSERT INTO custos_lancamentos (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(user.companyId, competenciaId, l.matricula, l.nome, l.setor, l.cargo, ...CAMPOS_VALOR.map((k) => l[k]), user.id, user.id);
  return Number(r.lastInsertRowid);
}

export function getLancamentoCusto(db: DB, companyId: number, id: number) {
  const r = db
    .prepare(
      `SELECT l.*, c.competencia FROM custos_lancamentos l JOIN custos_competencias c ON c.id = l.competencia_id
       WHERE l.id = ? AND l.company_id = ?`,
    )
    .get(id, companyId) as (Record<string, unknown> & { competencia: string }) | undefined;
  if (!r) throw new NotFoundError('Lançamento de custo não encontrado.');
  return { competencia: r.competencia, lancamento: mapLanc(r) };
}

export function detalheLancamentoCusto(db: DB, companyId: number, id: number) {
  const { competencia, lancamento } = getLancamentoCusto(db, companyId, id);
  const comp = getCompetencia(db, companyId, competencia);
  return {
    competencia,
    premissas: comp.premissas,
    premissasOrigem: comp.premissasOrigem,
    premissasConferidas: comp.premissasConferidas,
    lancamento,
    calculo: serializarCusto(calcularCusto(lancamento, comp.premissas)),
    memoria: memoriaCalculo(lancamento, comp.premissas),
  };
}

function validar(db: DB, companyId: number, competenciaId: number, input: ReturnType<typeof cleanLanc>, ignorarId?: number) {
  const erros = validarLancamentoCusto({ ...input, ...input.valores });
  const dup = db
    .prepare('SELECT id FROM custos_lancamentos WHERE company_id = ? AND competencia_id = ? AND matricula = ? AND id <> ?')
    .get(companyId, competenciaId, input.matricula, ignorarId ?? -1);
  if (dup) erros.push({ campo: 'matricula', mensagem: `A matrícula ${input.matricula} já tem lançamento nesta competência.` });
  if (erros.length) throw new ValidationError(erros);
  return { matricula: input.matricula, nome: input.nome, setor: input.setor, cargo: input.cargo, ...normalizarValores(input.valores) };
}

export function createLancamentoCusto(db: DB, user: AuthUser, comp: string, body: Record<string, unknown>) {
  const c = getCompetencia(db, user.companyId, comp);
  const l = validar(db, user.companyId, c.id, cleanLanc(body));
  return transaction(db, () => {
    const id = insertLancamento(db, user, c.id, l);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'custos', acao: 'criar', entidade: 'lancamento', entidadeId: id, detalhes: { competencia: comp } });
    return detalheLancamentoCusto(db, user.companyId, id);
  });
}

export function updateLancamentoCusto(db: DB, user: AuthUser, id: number, body: Record<string, unknown>) {
  const { competencia, lancamento } = getLancamentoCusto(db, user.companyId, id);
  const c = getCompetencia(db, user.companyId, competencia);
  const l = validar(db, user.companyId, c.id, cleanLanc({ ...lancamento, ...body }), id);
  return transaction(db, () => {
    db.prepare(
      `UPDATE custos_lancamentos SET matricula = ?, nome = ?, setor = ?, cargo = ?, ${CAMPOS_VALOR.map((k) => `${COL[k]} = ?`).join(', ')},
       updated_at = datetime('now'), updated_by = ? WHERE id = ? AND company_id = ?`,
    ).run(l.matricula, l.nome, l.setor, l.cargo, ...CAMPOS_VALOR.map((k) => l[k]), user.id, id, user.companyId);
    // Auditoria registra autoria e campos alterados, nunca os valores de remuneração.
    const alterados = (['matricula', 'nome', 'setor', 'cargo', ...CAMPOS_VALOR] as const).filter(
      (k) => String((lancamento as unknown as Record<string, string>)[k]) !== String((l as Record<string, string>)[k]),
    );
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'custos', acao: 'alterar', entidade: 'lancamento', entidadeId: id, detalhes: { competencia, camposAlterados: alterados } });
    return detalheLancamentoCusto(db, user.companyId, id);
  });
}

export function deleteLancamentoCusto(db: DB, user: AuthUser, id: number) {
  const { competencia } = getLancamentoCusto(db, user.companyId, id);
  transaction(db, () => {
    db.prepare('DELETE FROM custos_lancamentos WHERE id = ? AND company_id = ?').run(id, user.companyId);
    audit(db, { companyId: user.companyId, userId: user.id, modulo: 'custos', acao: 'excluir', entidade: 'lancamento', entidadeId: id, detalhes: { competencia } });
  });
}

export { insertLancamento, COL as CUSTOS_COLUNAS, PCOL as PREMISSAS_COLUNAS };
