// Função do Netlify que atende /api/* na versão de demonstração (ver server/netlify/demo.ts).
import { getStore } from '@netlify/blobs';
import { criarHandlerDemo, type ArmazemBase } from '../../server/netlify/demo';

const CHAVE = 'base-sqlite';
const loja = () => getStore({ name: 'nexo-gestao-demo', consistency: 'strong' });

const armazem: ArmazemBase = {
  async ler(etagAtual) {
    const r = await loja().getWithMetadata(CHAVE, { type: 'arrayBuffer', ...(etagAtual ? { etag: etagAtual } : {}) });
    if (!r) return null;
    return { etag: r.etag ?? '', dados: r.data ? new Uint8Array(r.data) : null };
  },
  async gravar(dados, etagEsperada) {
    const corpo = dados.buffer.slice(dados.byteOffset, dados.byteOffset + dados.byteLength) as ArrayBuffer;
    const r = await loja().set(CHAVE, corpo, etagEsperada ? { onlyIfMatch: etagEsperada } : { onlyIfNew: true });
    if (!r.modified) return null;
    return r.etag ?? (await loja().getMetadata(CHAVE))?.etag ?? null;
  },
};

const tratar = criarHandlerDemo({
  armazem,
  arquivo: '/tmp/nexo-gestao-demo.db',
  senha: process.env.NEXO_SENHA || undefined,
  secureCookies: true,
});

export default (req: Request) => tratar(req);

export const config = { path: '/api/*' };
