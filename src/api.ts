import { useCallback, useEffect, useRef, useState } from 'react';

export interface ErroCampo {
  campo: string;
  mensagem: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public campos: ErroCampo[] = [],
    public detalhes?: unknown,
  ) {
    super(message);
  }
  campo(nome: string): string | undefined {
    return this.campos.find((c) => c.campo === nome)?.mensagem;
  }
}

export async function api<T>(url: string, opts: { method?: string; body?: unknown; raw?: Blob | ArrayBuffer; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
  let body: BodyInit | undefined;
  if (opts.raw !== undefined) {
    body = opts.raw;
    headers['Content-Type'] = 'application/octet-stream';
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, credentials: 'same-origin' });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 401 && !url.endsWith('/auth/login')) window.dispatchEvent(new Event('nexo:nao-autenticado'));
    throw new ApiError(res.status, String(data.erro ?? 'Erro inesperado.'), (data.campos as ErroCampo[]) ?? [], data.detalhes);
  }
  return data as T;
}

export function useApi<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!url);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(url);
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'Falha de conexão com o servidor.'));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [url]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** Adiciona parâmetros de consulta preservando os existentes. */
export function withQuery(url: string, params: Record<string, string | number | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `${url}${url.includes('?') ? '&' : '?'}${s}` : url;
}
