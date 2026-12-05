/**
 * Versão de demonstração para as funções do Netlify.
 *
 * As funções do Netlify não têm disco permanente e podem rodar em várias cópias ao mesmo tempo. Para testar o
 * sistema sem um banco de dados externo, a base SQLite inteira (só dados fictícios, poucas centenas de KB) fica
 * guardada no armazenamento do site (Netlify Blobs):
 *   1. antes de cada requisição, a cópia local é conferida pela versão (etag) e baixada se outra cópia mudou;
 *   2. a requisição roda na aplicação Express de sempre, sobre a cópia local;
 *   3. se algo foi gravado, o arquivo é enviado de volta — só se ninguém tiver gravado antes (gravação
 *      condicional). Se alguém gravou, a resposta vira 409 e a próxima requisição recarrega a base.
 * Serve para demonstração com uma ou poucas pessoas; para uso real o sistema deve apontar para um banco Postgres.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { openDb, type DB } from '../db';
import { createApp } from '../app';
import { SENHA_TESTE, aplicarSenha, seed } from '../seed';

export interface ArmazemBase {
  /**
   * Lê a base salva. `null`: ainda não existe. `dados: null`: a versão salva ainda é `etagAtual`
   * (a cópia local continua válida).
   */
  ler(etagAtual: string | null): Promise<{ etag: string; dados: Uint8Array | null } | null>;
  /** Grava só se a versão salva ainda for `etagEsperada` (`null`: só se ainda não existir). Devolve a nova versão ou `null` em conflito. */
  gravar(dados: Uint8Array, etagEsperada: string | null): Promise<string | null>;
}

export interface OpcoesDemo {
  armazem: ArmazemBase;
  /** Arquivo local da cópia (no Netlify, dentro de /tmp). */
  arquivo: string;
  /** Senha dos usuários; sem ela, vale a senha de teste de server/seed.ts. */
  senha?: string;
  secureCookies?: boolean;
}

const SEM_REPASSE = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length']);

const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export function criarHandlerDemo(o: OpcoesDemo) {
  let db: DB | null = null;
  let app: ReturnType<typeof createApp> | null = null;
  let etag: string | null = null;
  let valida = false;
  let servidor: { server: Server; porta: number } | null = null;
  let fila: Promise<unknown> = Promise.resolve();

  const fechar = () => {
    db?.close();
    db = null;
    app = null;
  };
  const limparArquivo = () => {
    for (const f of [o.arquivo, `${o.arquivo}-journal`]) rmSync(f, { force: true });
  };
  const abrir = () => {
    db = openDb(o.arquivo, { wal: false });
    app = createApp(db, { secureCookies: o.secureCookies });
  };
  const lerArquivo = () => new Uint8Array(readFileSync(o.arquivo));
  const totalAlteracoes = () => (db!.prepare('SELECT total_changes() AS n').get() as { n: number }).n;

  async function salvar(esperada: string | null): Promise<boolean> {
    const nova = await o.armazem.gravar(lerArquivo(), esperada);
    if (nova === null) {
      valida = false;
      return false;
    }
    etag = nova;
    valida = true;
    return true;
  }

  async function sincronizar(tentativas = 3): Promise<void> {
    const r = await o.armazem.ler(valida ? etag : null);
    if (r === null) {
      // Nenhuma base salva ainda: começa vazia, só com os usuários de teste.
      fechar();
      limparArquivo();
      abrir();
      seed(db!, undefined, o.senha ?? SENHA_TESTE);
      if (await salvar(null)) return;
      if (tentativas <= 1) throw new Error('Não foi possível criar a base de demonstração.');
      return sincronizar(tentativas - 1); // outra cópia criou ao mesmo tempo: usa a dela
    }
    if (r.dados === null) {
      if (valida && r.etag === etag && db) return;
      valida = false;
      if (tentativas <= 1) throw new Error('Não foi possível ler a base de demonstração.');
      return sincronizar(tentativas - 1);
    }
    fechar();
    limparArquivo();
    writeFileSync(o.arquivo, r.dados);
    abrir();
    etag = r.etag;
    valida = true;
    if (o.senha && aplicarSenha(db!, o.senha) && !(await salvar(etag))) return sincronizar(tentativas - 1);
  }

  async function porta(): Promise<number> {
    if (servidor) return servidor.porta;
    const server = createServer((req, res) => {
      if (!app) {
        res.statusCode = 503;
        res.end();
        return;
      }
      app(req, res);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    servidor = { server, porta: (server.address() as AddressInfo).port };
    return servidor.porta;
  }

  /** Repassa a requisição para a aplicação Express (a mesma do servidor local) e devolve a resposta. */
  async function encaminhar(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const caminho = url.pathname.replace(/^\/\.netlify\/functions\/api(?=\/|$)/, '/api');
    const headers = new Headers(req.headers);
    for (const h of ['host', 'content-length', 'connection', 'accept-encoding']) headers.delete(h);
    const corpo = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
    const r = await fetch(`http://127.0.0.1:${await porta()}${caminho}${url.search}`, { method: req.method, headers, body: corpo, redirect: 'manual' });
    const saida = new Headers();
    for (const [k, v] of r.headers) if (!SEM_REPASSE.has(k)) saida.append(k, v);
    const semCorpo = req.method === 'HEAD' || r.status === 204 || r.status === 304;
    return new Response(semCorpo ? null : await r.arrayBuffer(), { status: r.status, headers: saida });
  }

  async function tratar(req: Request): Promise<Response> {
    try {
      await sincronizar();
    } catch (e) {
      console.error('[demo] base indisponível:', e instanceof Error ? e.message : e);
      valida = false;
      return json(503, { erro: 'A base de demonstração está indisponível no momento. Tente de novo em instantes.' });
    }
    if (new URL(req.url).pathname.endsWith('/api/saude')) {
      return json(200, { ok: true, modo: 'demonstracao', node: process.version, exemplos: existsSync(`${process.cwd()}/fixtures/Controle_de_Ferias.xlsx`) || !!process.env.NEXO_EXEMPLOS });
    }
    const antes = totalAlteracoes();
    let resposta: Response;
    try {
      resposta = await encaminhar(req);
    } catch (e) {
      console.error('[demo] falha ao processar:', e instanceof Error ? e.message : e);
      valida = false;
      return json(500, { erro: 'Não foi possível concluir a operação. Nada foi alterado; tente novamente.' });
    }
    if (totalAlteracoes() === antes) return resposta;
    try {
      if (await salvar(etag)) return resposta;
      return json(409, { erro: 'Outra alteração foi gravada ao mesmo tempo. Recarregue a página e tente de novo.' });
    } catch (e) {
      console.error('[demo] falha ao salvar:', e instanceof Error ? e.message : e);
      valida = false;
      return json(503, { erro: 'Não foi possível salvar a alteração. Tente de novo.' });
    }
  }

  const handler = (req: Request): Promise<Response> => {
    // Uma requisição por vez sobre a mesma cópia (no Netlify cada cópia já recebe uma por vez).
    const p = fila.then(() => tratar(req));
    fila = p.catch(() => undefined);
    return p;
  };
  handler.encerrar = async () => {
    await fila;
    fechar();
    if (servidor) {
      const s = servidor.server;
      await new Promise<void>((ok) => {
        s.close(() => ok());
        s.closeAllConnections();
      });
    }
    servidor = null;
  };
  return handler;
}
