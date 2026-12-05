import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DB } from './db';

export type Modulo = 'ferias' | 'custos';

export interface AuthUser {
  id: number;
  companyId: number;
  companyName: string;
  timezone: string;
  email: string;
  name: string;
  isAdmin: boolean;
  perms: Record<Modulo, boolean>;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

export const SESSION_COOKIE = 'nexo_sid';
const SESSION_DAYS = 7;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(expected, actual);
}

export function createSession(db: DB, userId: number): string {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return token;
}

export function destroySession(db: DB, token: string) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function sessionToken(req: Request): string | null {
  return readCookie(req, SESSION_COOKIE);
}

export function cookieHeader(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`;
}

export function clearCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

interface UserRow {
  id: number;
  company_id: number;
  company_name: string;
  timezone: string;
  email: string;
  name: string;
  is_admin: number;
  perm_ferias: number;
  perm_custos: number;
}

export function loadUser(db: DB, token: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.company_id, c.name AS company_name, c.timezone, u.email, u.name, u.is_admin, u.perm_ferias, u.perm_custos
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN companies c ON c.id = u.company_id
       WHERE s.token = ? AND s.expires_at > ?`,
    )
    .get(token, new Date().toISOString()) as UserRow | undefined;
  if (!row) return null;
  return {
    id: row.id,
    companyId: row.company_id,
    companyName: row.company_name,
    timezone: row.timezone,
    email: row.email,
    name: row.name,
    isAdmin: !!row.is_admin,
    perms: { ferias: !!row.perm_ferias, custos: !!row.perm_custos },
  };
}

/** Carrega o usuário da sessão em cada requisição; nenhuma rota de dados confia no cliente. */
export function authenticate(db: DB) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = sessionToken(req);
    if (token) req.user = loadUser(db, token) ?? undefined;
    next();
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ erro: 'Sessão expirada ou inexistente. Entre novamente.' });
    return;
  }
  next();
}

export function requirePerm(modulo: Modulo) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ erro: 'Sessão expirada ou inexistente. Entre novamente.' });
      return;
    }
    if (!req.user.perms[modulo]) {
      res.status(403).json({ erro: modulo === 'ferias' ? 'Seu usuário não tem acesso ao Controle de Férias.' : 'Seu usuário não tem acesso ao Custo de Pessoal.' });
      return;
    }
    next();
  };
}
