import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// SQLite nativo do Node 22 (sem dependência compilada). Carregado em tempo de execução para que
// empacotadores (Vite, esbuild do Netlify) não tentem resolver o especificador "node:sqlite".
const carregarSqlite = (): typeof import('node:sqlite') => {
  const p = process as unknown as { getBuiltinModule?: (id: string) => unknown };
  if (typeof p.getBuiltinModule === 'function') return p.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
  return createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
};
const { DatabaseSync } = carregarSqlite();

export type DB = DatabaseSyncType;

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  perm_ferias INTEGER NOT NULL DEFAULT 0,
  perm_custos INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- ---------------------------------------------------------------- Férias (NEXO DP)
CREATE TABLE IF NOT EXISTS ferias_config (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id),
  referencia_modo TEXT NOT NULL DEFAULT 'hoje' CHECK (referencia_modo IN ('hoje', 'fixa')),
  referencia_data TEXT,
  dias_direito INTEGER NOT NULL DEFAULT 30,
  limite_atencao INTEGER NOT NULL DEFAULT 90,
  limite_critico INTEGER NOT NULL DEFAULT 30,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS ferias_departamentos (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  nome TEXT NOT NULL,
  ordem INTEGER NOT NULL,
  UNIQUE (company_id, nome)
);

CREATE TABLE IF NOT EXISTS ferias_colaboradores (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  codigo TEXT NOT NULL,
  nome TEXT NOT NULL,
  departamento TEXT NOT NULL,
  cargo TEXT NOT NULL DEFAULT '',
  data_admissao TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id),
  UNIQUE (company_id, codigo)
);

CREATE TABLE IF NOT EXISTS ferias_lancamentos (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  colaborador_id INTEGER NOT NULL REFERENCES ferias_colaboradores(id) ON DELETE CASCADE,
  data_inicio TEXT NOT NULL,
  data_fim TEXT NOT NULL,
  aprovacao TEXT NOT NULL CHECK (aprovacao IN ('Aprovada', 'Aguardando', 'Reprovada')),
  observacoes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id),
  CHECK (data_fim >= data_inicio)
);
CREATE INDEX IF NOT EXISTS ix_ferias_lanc_colab ON ferias_lancamentos(colaborador_id);

-- ---------------------------------------------------------------- Custo de Pessoal (NEXO Gestão)
CREATE TABLE IF NOT EXISTS custos_competencias (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  competencia TEXT NOT NULL,
  inss_rat_terceiros TEXT NOT NULL,
  fgts TEXT NOT NULL,
  provisao_13 TEXT NOT NULL,
  provisao_ferias TEXT NOT NULL,
  encargos_provisoes TEXT NOT NULL,
  premissas_origem TEXT NOT NULL,
  premissas_conferidas INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id),
  premissas_updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  premissas_updated_by INTEGER REFERENCES users(id),
  UNIQUE (company_id, competencia)
);

CREATE TABLE IF NOT EXISTS custos_lancamentos (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  competencia_id INTEGER NOT NULL REFERENCES custos_competencias(id) ON DELETE CASCADE,
  matricula TEXT NOT NULL,
  nome TEXT NOT NULL,
  setor TEXT NOT NULL,
  cargo TEXT NOT NULL DEFAULT '',
  salario_base TEXT NOT NULL DEFAULT '0',
  horas_extras TEXT NOT NULL DEFAULT '0',
  comissoes TEXT NOT NULL DEFAULT '0',
  vale_refeicao TEXT NOT NULL DEFAULT '0',
  vale_transporte TEXT NOT NULL DEFAULT '0',
  plano_saude TEXT NOT NULL DEFAULT '0',
  seguro_vida TEXT NOT NULL DEFAULT '0',
  cesta_basica TEXT NOT NULL DEFAULT '0',
  outros_beneficios TEXT NOT NULL DEFAULT '0',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by INTEGER REFERENCES users(id),
  UNIQUE (competencia_id, matricula)
);

-- ---------------------------------------------------------------- Importação e auditoria
CREATE TABLE IF NOT EXISTS import_previews (
  id TEXT PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  modulo TEXT NOT NULL,
  arquivo_nome TEXT NOT NULL,
  arquivo_hash TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS importacoes (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  modulo TEXT NOT NULL,
  arquivo_nome TEXT NOT NULL,
  arquivo_hash TEXT NOT NULL,
  competencia TEXT,
  resumo TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Auditoria sem valores de remuneração nem observações pessoais.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER REFERENCES users(id),
  modulo TEXT NOT NULL,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT,
  detalhes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_audit_company ON audit_log(company_id, modulo, created_at);
`;

/**
 * Abre (ou cria) a base. `wal: false` mantém tudo num único arquivo após cada transação — usado na versão
 * de demonstração do Netlify, que copia o arquivo inteiro para o armazenamento do site.
 */
export function openDb(file: string, opts: { wal?: boolean } = {}): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec(opts.wal === false ? 'PRAGMA journal_mode = DELETE;' : 'PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return db;
}

/** Executa fn em uma transação. Qualquer exceção desfaz tudo e a base volta ao estado anterior. */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function audit(
  db: DB,
  e: { companyId: number; userId: number | null; modulo: 'ferias' | 'custos' | 'plataforma'; acao: string; entidade: string; entidadeId?: string | number | null; detalhes?: unknown },
) {
  db.prepare('INSERT INTO audit_log (company_id, user_id, modulo, acao, entidade, entidade_id, detalhes) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    e.companyId,
    e.userId,
    e.modulo,
    e.acao,
    e.entidade,
    e.entidadeId === undefined || e.entidadeId === null ? null : String(e.entidadeId),
    e.detalhes === undefined ? null : JSON.stringify(e.detalhes),
  );
}
