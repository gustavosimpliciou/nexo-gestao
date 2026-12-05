import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarHandlerDemo, type ArmazemBase } from '../server/netlify/demo';
import { SENHA_TESTE } from '../server/seed';

/** Armazém em memória com as mesmas regras do Netlify Blobs: versão (etag) e gravação condicional. */
function armazemMemoria() {
  let dados: Uint8Array | null = null;
  let versao = 0;
  let antesDeGravar: (() => void) | null = null;
  const etag = () => `"v${versao}"`;
  const armazem: ArmazemBase = {
    async ler(etagAtual) {
      if (!dados) return null;
      if (etagAtual === etag()) return { etag: etag(), dados: null };
      return { etag: etag(), dados: new Uint8Array(dados) };
    },
    async gravar(novos, esperada) {
      const gancho = antesDeGravar;
      antesDeGravar = null;
      gancho?.();
      if (esperada === null ? dados !== null : esperada !== etag()) return null;
      dados = new Uint8Array(novos);
      versao++;
      return etag();
    },
  };
  return {
    armazem,
    versao: () => versao,
    /** Simula outra cópia da função gravando entre a leitura e a gravação desta. */
    concorrenteGravaAntes: () => {
      antesDeGravar = () => {
        versao++;
      };
    },
  };
}

type Handler = ReturnType<typeof criarHandlerDemo>;
const URL_BASE = 'https://nexo-demo.test';

async function chamar(h: Handler, metodo: string, caminho: string, opts: { cookie?: string; json?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.json !== undefined) headers['content-type'] = 'application/json';
  const r = await h(new Request(URL_BASE + caminho, { method: metodo, headers, body: opts.json === undefined ? undefined : JSON.stringify(opts.json) }));
  const texto = await r.text();
  return { status: r.status, corpo: texto ? JSON.parse(texto) : null, setCookie: r.headers.getSetCookie() };
}

async function entrar(h: Handler, senha = SENHA_TESTE) {
  const r = await chamar(h, 'POST', '/api/auth/login', { json: { email: 'admin@nexo.local', senha } });
  expect(r.status, JSON.stringify(r.corpo)).toBe(200);
  expect(r.setCookie[0]).toMatch(/Secure/);
  return r.setCookie[0].split(';')[0];
}

let pasta: string;
let handlers: Handler[] = [];
const novo = (arm: ArmazemBase, nome: string, senha?: string) => {
  const h = criarHandlerDemo({ armazem: arm, arquivo: join(pasta, `${nome}.db`), senha, secureCookies: true });
  handlers.push(h);
  return h;
};

beforeEach(() => {
  pasta = mkdtempSync(join(tmpdir(), 'nexo-demo-'));
  handlers = [];
});
afterEach(async () => {
  for (const h of handlers) await h.encerrar();
  rmSync(pasta, { recursive: true, force: true });
});

describe('demonstração no Netlify (base guardada no armazenamento do site)', () => {
  it('cria a base na primeira chamada e informa a saúde', async () => {
    const mem = armazemMemoria();
    const a = novo(mem.armazem, 'a');
    const r = await chamar(a, 'GET', '/api/saude');
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ ok: true, modo: 'demonstracao' });
    expect(mem.versao()).toBe(1);
    expect((await chamar(a, 'GET', '/api/auth/me')).status).toBe(401);
  });

  it('sessão e importação funcionam entre cópias diferentes da função', async () => {
    const mem = armazemMemoria();
    const a = novo(mem.armazem, 'a');
    const b = novo(mem.armazem, 'b');
    const cookie = await entrar(a);
    const me = await chamar(b, 'GET', '/api/auth/me', { cookie });
    expect(me.status).toBe(200);
    expect(me.corpo.usuario.email).toBe('admin@nexo.local');

    // Prévia gerada numa cópia e confirmada em outra.
    const previa = await chamar(a, 'POST', '/api/importacao/exemplo/ferias', { cookie });
    expect(previa.status, JSON.stringify(previa.corpo)).toBe(200);
    const conf = await chamar(b, 'POST', `/api/importacao/${previa.corpo.id}/confirmar`, { cookie, json: { atualizarExistentes: true } });
    expect(conf.status, JSON.stringify(conf.corpo)).toBe(200);

    const resumo = await chamar(a, 'GET', '/api/ferias/resumo?ref=2026-11-30', { cookie });
    expect(resumo.status).toBe(200);
    expect(resumo.corpo.kpis).toMatchObject({ colaboradores: 15, deFerias: 2, agendadas: 6, criticos: 1, atencao: 1, saldoAProgramar: 180 });

    // Consulta sem alteração não regrava a base.
    const v = mem.versao();
    await chamar(b, 'GET', '/api/ferias/colaboradores', { cookie });
    expect(mem.versao()).toBe(v);
  });

  it('gravação simultânea em outra cópia: responde 409 e a próxima chamada recarrega a base', async () => {
    const mem = armazemMemoria();
    const a = novo(mem.armazem, 'a');
    const cookie = await entrar(a);
    mem.concorrenteGravaAntes();
    const conflito = await chamar(a, 'POST', '/api/ferias/colaboradores', {
      cookie,
      json: { codigo: 'T1', nome: 'Pessoa Teste', departamento: 'Operações', cargo: 'Analista', dataAdmissao: '2024-03-01' },
    });
    expect(conflito.status).toBe(409);
    // A alteração não foi salva; a sessão (já salva antes) continua valendo.
    const lista = await chamar(a, 'GET', '/api/ferias/colaboradores', { cookie });
    expect(lista.status).toBe(200);
    expect(lista.corpo.colaboradores).toHaveLength(0);
    const deNovo = await chamar(a, 'POST', '/api/ferias/colaboradores', {
      cookie,
      json: { codigo: 'T1', nome: 'Pessoa Teste', departamento: 'Operações', cargo: 'Analista', dataAdmissao: '2024-03-01' },
    });
    expect(deNovo.status).toBe(201);
  });

  it('senha definida na configuração do site substitui a senha de teste', async () => {
    const mem = armazemMemoria();
    await chamar(novo(mem.armazem, 'a'), 'GET', '/api/saude');
    const c = novo(mem.armazem, 'c', 'Outra-senha-de-teste-42');
    expect((await chamar(c, 'POST', '/api/auth/login', { json: { email: 'admin@nexo.local', senha: SENHA_TESTE } })).status).toBe(401);
    await entrar(c, 'Outra-senha-de-teste-42');
  });

  it('rotas acessadas pelo caminho interno da função também funcionam', async () => {
    const mem = armazemMemoria();
    const a = novo(mem.armazem, 'a');
    const r = await chamar(a, 'GET', '/.netlify/functions/api/auth/me');
    expect(r.status).toBe(401);
    expect(r.corpo.erro).toMatch(/Sessão/);
  });
});
