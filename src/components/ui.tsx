import { Component, useEffect, useId, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { formatDateBR, isValidISODate, parseDateBR } from '../../shared/dates';
import { formatNumberBR, parseNumberBR } from '../../shared/format';
import type { ApiError } from '../api';

// ---------------------------------------------------------------- ícones
const svg = (path: ReactNode, size = 18) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {path}
  </svg>
);
export const Icon = {
  importar: (s = 22) =>
    svg(
      <>
        <path d="M12 3v11" />
        <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
        <path d="M4 15v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3" />
      </>,
      s,
    ),
  seta: (s = 26) =>
    svg(
      <>
        <path d="M4 12h15" />
        <path d="m13 6 6 6-6 6" />
      </>,
      s,
    ),
  fechar: () =>
    svg(
      <>
        <path d="M6 6l12 12" />
        <path d="M18 6 6 18" />
      </>,
    ),
  mais: () =>
    svg(
      <>
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </>,
    ),
  voltar: () =>
    svg(
      <>
        <path d="M20 12H5" />
        <path d="m11 6-6 6 6 6" />
      </>,
    ),
  cadeado: () =>
    svg(
      <>
        <rect x="5" y="11" width="14" height="9" rx="2" />
        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      </>,
    ),
};

export function Loading({ texto = 'Carregando…' }: { texto?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" /> {texto}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }: { error: ApiError | Error | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="notice danger" role="alert">
      <div className="grow">
        <strong>Não foi possível carregar</strong>
        {error.message}
      </div>
      {onRetry && (
        <button className="btn btn-sm" onClick={onRetry}>
          Tentar de novo
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- status
const STATUS_CLASS: Record<string, string> = {
  Crítico: 'st-critico',
  Atenção: 'st-atencao',
  Pendente: 'st-pendente',
  Programado: 'st-programado',
  Quitado: 'st-quitado',
  'Em aquisição': 'st-aquisicao',
  // situação de lançamento
  'Em andamento': 'st-quitado',
  Agendada: 'st-programado',
  Concluída: 'st-pendente',
  Reprovada: 'st-critico',
};
export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS_CLASS[status] ?? 'st-pendente'}`}>{status}</span>;
}
export function AprovacaoTag({ aprovacao }: { aprovacao: string }) {
  return <span className={`aprov ${aprovacao === 'Reprovada' ? 'reprovada' : ''}`}>{aprovacao}</span>;
}

export function LegendaTipos() {
  return (
    <div className="legenda-tipos" aria-label="Legenda das colunas">
      <span>
        <i className="informado" /> Informado pelo usuário (editável)
      </span>
      <span>
        <i className="calculado" /> Calculado pelo sistema
      </span>
    </div>
  );
}

export function Kpi({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'gold' | 'danger' | 'warn' }) {
  return (
    <div className={`kpi ${tone ?? ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {note && <div className="kpi-note">{note}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- modal (dialog nativo: foco preso e Esc)
export function Modal({ titulo, aberto, onFechar, children, largura }: { titulo: string; aberto: boolean; onFechar: () => void; children: ReactNode; largura?: number }) {
  const ref = useRef<HTMLDialogElement>(null);
  const tituloId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);
  return (
    <dialog ref={ref} className="modal" aria-labelledby={tituloId} onClose={onFechar} onCancel={onFechar} style={largura ? { width: `min(${largura}px, calc(100vw - 24px))` } : undefined}>
      {aberto && (
        <>
          <div className="modal-head">
            <h2 id={tituloId}>{titulo}</h2>
            <button className="icon-btn" onClick={onFechar} aria-label="Fechar">
              {Icon.fechar()}
            </button>
          </div>
          <div className="modal-body">{children}</div>
        </>
      )}
    </dialog>
  );
}

// ---------------------------------------------------------------- campos
export function Field({ label, erro, hint, children, editavel, className }: { label: ReactNode; erro?: string; hint?: ReactNode; children: ReactNode; editavel?: boolean; className?: string }) {
  return (
    <label className={`field ${erro ? 'has-error' : ''} ${editavel ? 'field-editavel' : ''} ${className ?? ''}`}>
      <span>{label}</span>
      {children}
      {hint && !erro && <span className="hint">{hint}</span>}
      {erro && <span className="err">{erro}</span>}
    </label>
  );
}

/** Data em dd/mm/aaaa (independe do idioma do navegador). Valor interno ISO AAAA-MM-DD. */
export function DateInput({ value, onChange, id, required, ...rest }: { value: string; onChange: (iso: string) => void; id?: string; required?: boolean; 'aria-label'?: string; autoFocus?: boolean }) {
  const [texto, setTexto] = useState(isValidISODate(value) ? formatDateBR(value) : '');
  useEffect(() => {
    // Só sincroniza com valores ISO válidos; um texto ainda incompleto ("invalida:…") permanece como digitado.
    if (isValidISODate(value)) {
      if (parseDateBR(texto) !== value) setTexto(formatDateBR(value));
    } else if (!value && parseDateBR(texto)) setTexto('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      {...rest}
      id={id}
      inputMode="numeric"
      placeholder="dd/mm/aaaa"
      value={texto}
      required={required}
      maxLength={10}
      onChange={(e) => {
        let v = e.target.value.replace(/[^\d/]/g, '').replace(/\/{2,}/g, '/');
        if (/^\d{8}$/.test(v)) v = `${v.slice(0, 2)}/${v.slice(2, 4)}/${v.slice(4)}`;
        else if (/^\d{2}$/.test(v) && texto.length < v.length) v += '/';
        else if (/^\d{2}\/\d{2}$/.test(v) && texto.length < v.length) v += '/';
        setTexto(v);
        const iso = parseDateBR(v);
        onChange(iso && v.length === 10 ? iso : v ? `invalida:${v}` : '');
      }}
    />
  );
}

/** Valor monetário em R$ (aceita 1.234,56). Valor interno: texto decimal canônico. */
export function MoneyInput({ value, onChange, id, ...rest }: { value: string; onChange: (v: string) => void; id?: string; 'aria-label'?: string }) {
  const [texto, setTexto] = useState('');
  const [foco, setFoco] = useState(false);
  useEffect(() => {
    if (foco) return;
    if (value === '') setTexto('');
    else if (value.startsWith('invalido:')) setTexto(value.slice(9));
    else setTexto(formatNumberBR(value, 2));
  }, [value, foco]);
  return (
    <input
      {...rest}
      id={id}
      inputMode="decimal"
      className="num"
      value={texto}
      onFocus={() => setFoco(true)}
      onBlur={() => setFoco(false)}
      onChange={(e) => {
        setTexto(e.target.value);
        const n = parseNumberBR(e.target.value);
        onChange(e.target.value.trim() === '' ? '' : (n ?? `invalido:${e.target.value}`));
      }}
    />
  );
}

// ---------------------------------------------------------------- ordenação de tabelas
export type SortDir = 'asc' | 'desc';
export function useSort<T>(rows: T[], inicial: { chave: string; dir?: SortDir }, getters: Record<string, (r: T) => string | number | null | undefined>) {
  const [sort, setSort] = useState<{ chave: string; dir: SortDir }>({ chave: inicial.chave, dir: inicial.dir ?? 'asc' });
  const sorted = useMemo(() => {
    const g = getters[sort.chave];
    if (!g) return rows;
    const out = [...rows].sort((a, b) => {
      const va = g(a);
      const vb = g(b);
      if (va === vb) return 0;
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'pt-BR', { numeric: true });
      return sort.dir === 'asc' ? c : -c;
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const th = (chave: string, rotulo: ReactNode, props: { className?: string; title?: string } = {}) => (
    <th className={props.className} title={props.title} aria-sort={sort.chave === chave ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="sort" onClick={() => setSort((s) => ({ chave, dir: s.chave === chave && s.dir === 'asc' ? 'desc' : 'asc' }))}>
        {rotulo}
        <span aria-hidden="true">{sort.chave === chave ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
      </button>
    </th>
  );
  return { sorted, th };
}

export function normalizarBusca(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

// ---------------------------------------------------------------- erro de tela
/** Evita que um erro de renderização deixe a tela em branco. Nada é perdido: os dados estão no servidor. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { erro: Error | null }> {
  override state = { erro: null as Error | null };
  static getDerivedStateFromError(erro: Error) {
    return { erro };
  }
  override componentDidCatch(erro: Error, info: ErrorInfo) {
    console.error('Erro de interface:', erro.message, info.componentStack?.split('\n')[1]?.trim());
  }
  override render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div className="page">
        <div className="notice danger" role="alert">
          <div className="grow">
            <strong>Algo deu errado nesta tela</strong>
            Os dados gravados não foram afetados. Recarregue a página para continuar.
          </div>
          <button className="btn btn-sm" onClick={() => window.location.reload()}>
            Recarregar
          </button>
        </div>
      </div>
    );
  }
}
