import type { DB } from './db';
import { hashPassword, verifyPassword } from './auth';

/**
 * Usuários de teste para desenvolvimento local. A empresa começa com a base vazia:
 * nomes e valores fictícios só entram quando alguém importa os exemplos.
 * Senha de todos os usuários de teste: nexo2026
 */
export const USUARIOS_TESTE = [
  { email: 'admin@nexo.local', nome: 'Analista Admin', ferias: true, custos: true, admin: true },
  { email: 'ferias@nexo.local', nome: 'Analista de DP (férias)', ferias: true, custos: false, admin: false },
  { email: 'custos@nexo.local', nome: 'Controller (custos)', ferias: false, custos: true, admin: false },
] as const;
export const SENHA_TESTE = 'nexo2026';

export function seed(db: DB, empresa = 'Empresa Demonstração', senha = SENHA_TESTE) {
  const existe = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: number } | undefined;
  if (existe) return existe.id;
  const r = db.prepare('INSERT INTO companies (name) VALUES (?)').run(empresa);
  const companyId = Number(r.lastInsertRowid);
  const ins = db.prepare('INSERT INTO users (company_id, email, name, password_hash, perm_ferias, perm_custos, is_admin) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const u of USUARIOS_TESTE) ins.run(companyId, u.email, u.nome, hashPassword(senha), u.ferias ? 1 : 0, u.custos ? 1 : 0, u.admin ? 1 : 0);
  return companyId;
}

/**
 * Troca a senha de todos os usuários quando ela não confere com a informada (usado pela demonstração do
 * Netlify com a variável NEXO_SENHA). Devolve true se alterou alguma coisa.
 */
export function aplicarSenha(db: DB, senha: string): boolean {
  const primeiro = db.prepare('SELECT password_hash FROM users ORDER BY id LIMIT 1').get() as { password_hash: string } | undefined;
  if (!primeiro || verifyPassword(senha, primeiro.password_hash)) return false;
  const upd = db.prepare('UPDATE users SET password_hash = ? WHERE id = ?');
  for (const u of db.prepare('SELECT id FROM users').all() as { id: number }[]) upd.run(hashPassword(senha), u.id);
  db.prepare('DELETE FROM sessions').run();
  return true;
}

// Execução direta: npm run seed
if (process.argv[1] && /seed\.ts$/.test(process.argv[1])) {
  const { openDb } = await import('./db');
  const db = openDb(process.env.NEXO_DB ?? 'data/nexo.db');
  seed(db);
  console.log('Usuários de teste prontos:', USUARIOS_TESTE.map((u) => u.email).join(', '));
}
