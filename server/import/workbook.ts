import { excelSerialToISO, parseDateBR, type ISODate } from '../../shared/dates';
import { normalizeLabel, parseNumberBR } from '../../shared/format';
import { readXlsx, type RawCell } from './xlsx';

/** Célula normalizada. Para fórmulas, `formula` traz o texto e o valor é o resultado salvo pelo Excel (se houver). */
export type Cell =
  | { t: 'empty'; formula?: string }
  | { t: 'string'; v: string; formula?: string }
  | { t: 'number'; v: number; formula?: string }
  | { t: 'date'; v: ISODate; formula?: string }
  | { t: 'bool'; v: boolean; formula?: string }
  | { t: 'error'; v: string; formula?: string };

export interface Sheet {
  name: string;
  key: string;
  maxRow: number;
  maxCol: number;
  cell(row: number, col: number): Cell;
}

export interface Workbook {
  date1904: boolean;
  sheets: Sheet[];
  sheet(name: string): Sheet | undefined;
}

function toCell(raw: RawCell | undefined, date1904: boolean): Cell {
  if (!raw) return { t: 'empty' };
  const f = raw.formula ? { formula: raw.formula } : {};
  switch (raw.kind) {
    case 'n': {
      const n = raw.value as number;
      // Datas nativas: número de série com formato de data → data civil, sem fuso horário.
      if (raw.isDate && n >= 1 && n < 2958466) return { t: 'date', v: excelSerialToISO(n, date1904), ...f };
      return { t: 'number', v: n, ...f };
    }
    case 's': {
      const s = String(raw.value ?? '');
      return s.trim() === '' ? { t: 'empty', ...f } : { t: 'string', v: s, ...f };
    }
    case 'b':
      return { t: 'bool', v: !!raw.value, ...f };
    case 'e':
      return { t: 'error', v: String(raw.value), ...f };
    default:
      return { t: 'empty', ...f };
  }
}

export async function readWorkbook(buffer: Buffer | Uint8Array): Promise<Workbook> {
  const raw = readXlsx(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
  const sheets: Sheet[] = raw.sheets.map((s) => ({
    name: s.name,
    key: normalizeLabel(s.name),
    maxRow: s.maxRow,
    maxCol: s.maxCol,
    cell: (row: number, col: number) => toCell(s.cells.get(`${row}:${col}`), raw.date1904),
  }));
  return { date1904: raw.date1904, sheets, sheet: (name: string) => sheets.find((s) => s.key === normalizeLabel(name)) };
}

// ---------------------------------------------------------------- leitura de valores

export function cellText(c: Cell): string {
  switch (c.t) {
    case 'string':
      return c.v.trim();
    case 'number':
      return Number.isInteger(c.v) ? String(c.v) : String(c.v);
    case 'date':
      return c.v;
    case 'bool':
      return c.v ? 'VERDADEIRO' : 'FALSO';
    default:
      return '';
  }
}

export type Leitura<T> = { ok: true; valor: T } | { ok: false; motivo: string };

/** Datas nativas do Excel, números de série e textos dd/mm/aaaa. */
export function readDate(c: Cell, date1904 = false): Leitura<ISODate | null> {
  if (c.t === 'empty') return c.formula ? { ok: false, motivo: 'a fórmula não tem resultado salvo' } : { ok: true, valor: null };
  if (c.t === 'date') return { ok: true, valor: c.v };
  if (c.t === 'number') {
    if (c.v < 1 || c.v > 2958465) return { ok: false, motivo: `o número ${c.v} não corresponde a uma data` };
    return { ok: true, valor: excelSerialToISO(c.v, date1904) };
  }
  if (c.t === 'string') {
    const iso = parseDateBR(c.v);
    return iso ? { ok: true, valor: iso } : { ok: false, motivo: `"${c.v.trim()}" não é uma data no formato dd/mm/aaaa` };
  }
  return { ok: false, motivo: 'célula com erro ou valor não reconhecido' };
}

/** Números nativos ou textos no padrão brasileiro ("R$ 1.234,56"). Vazio = null. */
export function readNumber(c: Cell): Leitura<string | null> {
  if (c.t === 'empty') return c.formula ? { ok: false, motivo: 'a fórmula não tem resultado salvo' } : { ok: true, valor: null };
  if (c.t === 'number') return { ok: true, valor: String(c.v) };
  if (c.t === 'string') {
    const n = parseNumberBR(c.v);
    return n === null ? { ok: false, motivo: `"${c.v.trim()}" não é um valor numérico` } : { ok: true, valor: n };
  }
  return { ok: false, motivo: 'célula com erro ou valor não reconhecido' };
}

/** Identificadores textuais: preserva zeros à esquerda; números inteiros viram texto sem casas decimais. */
export function readId(c: Cell): string {
  if (c.t === 'number') return Number.isInteger(c.v) ? String(c.v) : String(c.v);
  if (c.t === 'string') return c.v.trim();
  return '';
}

// ---------------------------------------------------------------- cabeçalhos

export interface HeaderSpec {
  [campo: string]: string[];
}

/** Procura, nas primeiras linhas, a linha que contém todos os cabeçalhos obrigatórios e mapeia as colunas. */
export function findHeader(sheet: Sheet, spec: HeaderSpec, obrigatorios: string[], maxScan = 20): { row: number; cols: Record<string, number> } | null {
  for (let r = 1; r <= Math.min(sheet.maxRow, maxScan); r++) {
    const cols: Record<string, number> = {};
    for (let c = 1; c <= Math.max(sheet.maxCol, 1); c++) {
      const label = normalizeLabel(cellText(sheet.cell(r, c)));
      if (!label) continue;
      for (const [campo, aliases] of Object.entries(spec)) {
        if (cols[campo] === undefined && aliases.some((a) => label === a)) cols[campo] = c;
      }
    }
    if (obrigatorios.every((o) => cols[o] !== undefined)) return { row: r, cols };
  }
  return null;
}

export function colLetter(col: number): string {
  let s = '';
  let n = col;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
