import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import type { DB } from './db';
import { audit } from './db';
import { clearCookieHeader, cookieHeader, createSession, destroySession, requireAuth, requirePerm, sessionToken, verifyPassword } from './auth';
import * as ferias from './services/feriasService';
import { NotFoundError, ValidationError } from './services/feriasService';
import * as custos from './services/custosService';
import { ImportError, analisarArquivo, confirmarImportacao, descartarPrevia, historicoImportacoes, montarPrevia } from './import/service';
import { calcularFerias, calendarioAnual } from '../shared/ferias/engine';
import { yearOf } from '../shared/dates';

/** Pasta das planilhas de exemplo: ao lado do código-fonte, ou na raiz do pacote da função do Netlify. */
function pastaExemplos(): string {
  const candidatas = [process.env.NEXO_EXEMPLOS, join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures'), join(process.cwd(), 'fixtures')];
  return candidatas.find((p): p is string => !!p && existsSync(join(p, 'Controle_de_Ferias.xlsx'))) ?? join(process.cwd(), 'fixtures');
}
const EXEMPLOS = {
  ferias: 'Controle_de_Ferias.xlsx',
  custos: 'Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx',
} as const;

const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new NotFoundError('Registro não encontrado.');
  return n;
};
const body = (req: Request) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});

export function apiRouter(db: DB, opts: { secureCookies: boolean }): Router {
  const api = Router();
  api.use(express.json({ limit: '1mb' }));

  // ---------------------------------------------------------------- sessão
  api.post('/auth/login', (req, res) => {
    const { email, senha } = body(req);
    const row = db
      .prepare('SELECT id, password_hash, company_id FROM users WHERE email = ?')
      .get(typeof email === 'string' ? email.trim() : '') as { id: number; password_hash: string; company_id: number } | undefined;
    if (!row || typeof senha !== 'string' || !verifyPassword(senha, row.password_hash)) {
      res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
      return;
    }
    const token = createSession(db, row.id);
    audit(db, { companyId: row.company_id, userId: row.id, modulo: 'plataforma', acao: 'entrar', entidade: 'sessao' });
    res.setHeader('Set-Cookie', cookieHeader(token, opts.secureCookies));
    res.json({ ok: true });
  });

  api.post('/auth/logout', (req, res) => {
    const token = sessionToken(req);
    if (token) destroySession(db, token);
    res.setHeader('Set-Cookie', clearCookieHeader());
    res.json({ ok: true });
  });

  api.get('/auth/me', requireAuth, (req, res) => {
    const u = req.user!;
    res.json({ usuario: { nome: u.name, email: u.email, empresa: u.companyName, admin: u.isAdmin, permissoes: u.perms } });
  });

  // Situação das bases para a página inicial (somente contagens, sem valores).
  api.get('/inicio', requireAuth, (req, res) => {
    const u = req.user!;
    const out: Record<string, unknown> = {};
    if (u.perms.ferias) {
      const r = db.prepare('SELECT COUNT(*) AS n FROM ferias_colaboradores WHERE company_id = ?').get(u.companyId) as { n: number };
      out.ferias = { colaboradores: r.n };
    }
    if (u.perms.custos) {
      const r = db.prepare('SELECT COUNT(*) AS n, MAX(competencia) AS ultima FROM custos_competencias WHERE company_id = ?').get(u.companyId) as { n: number; ultima: string | null };
      out.custos = { competencias: r.n, ultima: r.ultima };
    }
    res.json(out);
  });

  // ---------------------------------------------------------------- férias
  const f = Router();
  f.use(requirePerm('ferias'));

  f.get('/resumo', (req, res) => {
    const ref = ferias.resolverReferencia(db, req.user!, req.query.ref);
    const r = calcularFerias(ferias.loadDataset(db, req.user!.companyId), ref.data);
    const { colaboradores, lancamentos, ...painel } = r;
    res.json({ ...painel, referencia: ref, totalLancamentos: lancamentos.length, totalColaboradores: colaboradores.length });
  });
  f.get('/colaboradores', (req, res) => {
    const ref = ferias.resolverReferencia(db, req.user!, req.query.ref);
    const r = calcularFerias(ferias.loadDataset(db, req.user!.companyId), ref.data);
    res.json({ referencia: ref, parametros: r.parametros, departamentos: r.porDepartamento.map((d) => d.departamento), colaboradores: r.colaboradores });
  });
  f.get('/colaboradores/:id', (req, res) => {
    const ref = ferias.resolverReferencia(db, req.user!, req.query.ref);
    const r = calcularFerias(ferias.loadDataset(db, req.user!.companyId), ref.data);
    const c = r.colaboradores.find((x) => x.id === id(req));
    if (!c) throw new NotFoundError('Colaborador não encontrado.');
    res.json({ referencia: ref, colaborador: c, lancamentos: r.lancamentos.filter((l) => l.colaboradorId === c.id) });
  });
  f.post('/colaboradores', (req, res) => res.status(201).json(ferias.createColaborador(db, req.user!, body(req))));
  f.put('/colaboradores/:id', (req, res) => res.json(ferias.updateColaborador(db, req.user!, id(req), body(req))));
  f.delete('/colaboradores/:id', (req, res) => {
    ferias.deleteColaborador(db, req.user!, id(req));
    res.json({ ok: true });
  });

  f.get('/lancamentos', (req, res) => {
    const ref = ferias.resolverReferencia(db, req.user!, req.query.ref);
    const r = calcularFerias(ferias.loadDataset(db, req.user!.companyId), ref.data);
    res.json({
      referencia: ref,
      lancamentos: r.lancamentos,
      colaboradores: r.colaboradores.map((c) => ({ id: c.id, codigo: c.codigo, nome: c.nome, departamento: c.departamento })),
      departamentos: r.porDepartamento.map((d) => d.departamento),
    });
  });
  f.post('/lancamentos', (req, res) => res.status(201).json(ferias.createLancamento(db, req.user!, body(req))));
  f.put('/lancamentos/:id', (req, res) => res.json(ferias.updateLancamento(db, req.user!, id(req), body(req))));
  f.delete('/lancamentos/:id', (req, res) => {
    ferias.deleteLancamento(db, req.user!, id(req));
    res.json({ ok: true });
  });

  f.get('/calendario', (req, res) => {
    const ref = ferias.resolverReferencia(db, req.user!, req.query.ref);
    const ano = req.query.ano ? Number(req.query.ano) : yearOf(ref.data);
    if (!Number.isInteger(ano) || ano < 1950 || ano > 2200) throw new ValidationError([{ campo: 'ano', mensagem: 'Ano inválido.' }]);
    const ds = ferias.loadDataset(db, req.user!.companyId);
    const status = new Map(calcularFerias(ds, ref.data).colaboradores.map((c) => [c.id, c.status]));
    const cal = calendarioAnual(ds, ano);
    res.json({ referencia: ref, ...cal, linhas: cal.linhas.map((l) => ({ ...l, status: status.get(l.colaboradorId) })), departamentos: ds.departamentos });
  });

  f.get('/config', (req, res) => {
    const historico = db
      .prepare(
        `SELECT a.acao, a.entidade, a.detalhes, a.created_at, u.name AS usuario FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.company_id = ? AND a.modulo = 'ferias' AND a.entidade IN ('configuracao', 'arquivo') ORDER BY a.id DESC LIMIT 20`,
      )
      .all(req.user!.companyId) as Record<string, unknown>[];
    res.json({ ...ferias.getConfig(db, req.user!.companyId), hoje: ferias.resolverReferencia(db, req.user!).hoje, historico: historico.map((h) => ({ ...h, detalhes: h.detalhes ? JSON.parse(String(h.detalhes)) : null })) });
  });
  f.put('/config', (req, res) => res.json(ferias.updateConfig(db, req.user!, body(req))));
  api.use('/ferias', f);

  // ---------------------------------------------------------------- custos
  const c = Router();
  c.use(requirePerm('custos'));
  c.get('/competencias', (req, res) => res.json(custos.listCompetencias(db, req.user!.companyId)));
  c.post('/competencias', (req, res) => res.status(201).json(custos.createCompetencia(db, req.user!, body(req))));
  c.get('/competencias/:comp', (req, res) => res.json(custos.competenciaCompleta(db, req.user!.companyId, String(req.params.comp))));
  c.delete('/competencias/:comp', (req, res) => {
    custos.deleteCompetencia(db, req.user!, String(req.params.comp));
    res.json({ ok: true });
  });
  c.put('/competencias/:comp/premissas', (req, res) => res.json(custos.updatePremissas(db, req.user!, String(req.params.comp), body(req))));
  c.get('/competencias/:comp/historico', (req, res) => {
    const comp = String(req.params.comp);
    const rows = db
      .prepare(
        `SELECT a.acao, a.entidade, a.detalhes, a.created_at, u.name AS usuario FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.company_id = ? AND a.modulo = 'custos' AND ((a.entidade IN ('premissas', 'competencia') AND a.entidade_id = ?) OR (a.entidade = 'arquivo' AND json_extract(a.detalhes, '$.competencia') = ?))
         ORDER BY a.id DESC LIMIT 30`,
      )
      .all(req.user!.companyId, comp, comp) as Record<string, unknown>[];
    res.json(rows.map((h) => ({ ...h, detalhes: h.detalhes ? JSON.parse(String(h.detalhes)) : null })));
  });
  c.post('/competencias/:comp/lancamentos', (req, res) => res.status(201).json(custos.createLancamentoCusto(db, req.user!, String(req.params.comp), body(req))));
  c.get('/lancamentos/:id', (req, res) => res.json(custos.detalheLancamentoCusto(db, req.user!.companyId, id(req))));
  c.put('/lancamentos/:id', (req, res) => res.json(custos.updateLancamentoCusto(db, req.user!, id(req), body(req))));
  c.delete('/lancamentos/:id', (req, res) => {
    custos.deleteLancamentoCusto(db, req.user!, id(req));
    res.json({ ok: true });
  });
  api.use('/custos', c);

  // ---------------------------------------------------------------- importação
  const imp = Router();
  imp.use(requireAuth);
  imp.post('/analisar', express.raw({ type: () => true, limit: '10mb' }), async (req, res) => {
    const nome = decodeURIComponent(String(req.headers['x-arquivo-nome'] ?? 'planilha.xlsx'));
    res.json(await analisarArquivo(db, req.user!, req.body as Buffer, nome));
  });
  imp.post('/exemplo/:modulo', async (req, res) => {
    const modulo = req.params.modulo as keyof typeof EXEMPLOS;
    if (!(modulo in EXEMPLOS)) throw new NotFoundError('Exemplo não encontrado.');
    const buffer = await readFile(join(pastaExemplos(), EXEMPLOS[modulo]));
    res.json(await analisarArquivo(db, req.user!, buffer, EXEMPLOS[modulo]));
  });
  imp.post('/:id/previa', (req, res) => {
    const { competencia } = body(req);
    res.json(montarPrevia(db, req.user!, String(req.params.id), { competencia: typeof competencia === 'string' ? competencia : undefined }));
  });
  imp.post('/:id/confirmar', (req, res) => res.json(confirmarImportacao(db, req.user!, String(req.params.id), body(req))));
  imp.delete('/:id', (req, res) => {
    descartarPrevia(db, req.user!, String(req.params.id));
    res.json({ ok: true });
  });
  imp.get('/historico', (req, res) => res.json(historicoImportacoes(db, req.user!, typeof req.query.modulo === 'string' ? req.query.modulo : undefined)));
  api.use('/importacao', imp);

  api.use((_req, res) => {
    res.status(404).json({ erro: 'Rota não encontrada.' });
  });

  // Erros: mensagens claras para o usuário, sem registrar corpo de requisição (que pode conter salários).
  api.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ValidationError) {
      res.status(400).json({ erro: err.message, campos: err.erros });
      return;
    }
    if (err instanceof NotFoundError) {
      res.status(404).json({ erro: err.message });
      return;
    }
    if (err instanceof ImportError) {
      res.status(err.status).json({ erro: err.message, detalhes: err.detalhes });
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ erro: 'Arquivo grande demais (limite de 10 MB).' });
      return;
    }
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ erro: 'Requisição inválida.' });
      return;
    }
    console.error(`[api] ${req.method} ${req.path} falhou:`, err instanceof Error ? err.message : 'erro desconhecido');
    res.status(500).json({ erro: 'Não foi possível concluir a operação. Nada foi alterado; tente novamente.' });
  });
  return api;
}
