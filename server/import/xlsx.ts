/**
 * Leitor mínimo de arquivos .xlsx (Office Open XML).
 *
 * Lê apenas o que o importador precisa: nomes das abas, valores digitados, fórmulas e o
 * resultado que o Excel salvou para cada fórmula (inclusive zero), estilos de data e o
 * sistema de datas 1900/1904. Não executa macros nem conteúdo externo.
 */
import { strFromU8, unzipSync } from 'fflate';

export interface RawCell {
  /** n = número, s = texto, b = lógico, e = erro, empty = sem valor salvo */
  kind: 'n' | 's' | 'b' | 'e' | 'empty';
  value: number | string | boolean | null;
  formula: string | null;
  isDate: boolean;
}

export interface RawSheet {
  name: string;
  maxRow: number;
  maxCol: number;
  cells: Map<string, RawCell>;
}

export interface RawWorkbook {
  date1904: boolean;
  sheets: RawSheet[];
}

const MAX_PARTE = 50 * 1024 * 1024;

function decodeXml(s: string): string {
  return s
    .replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e: string) => {
      switch (e) {
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'amp':
          return '&';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      }
    })
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeXml(m[2]);
  return out;
}

/** Texto de um nó com runs (<r><t>…</t></r>), ignorando a transcrição fonética. */
function richText(xml: string): string {
  const semFonetica = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of semFonetica.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) out += m[1] ? decodeXml(m[1]) : '';
  return out;
}

const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

export function isDateFormat(code: string): boolean {
  const limpo = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/General/gi, '');
  return /[dmyhs]/i.test(limpo.split(';')[0]);
}

function resolveTarget(target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `xl/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.') out.push(p);
  }
  return out.join('/');
}

function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function readXlsx(buffer: Uint8Array): RawWorkbook {
  const files = unzipSync(buffer, {
    filter: (f) => f.originalSize <= MAX_PARTE && /^(xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml))$/.test(f.name),
  });
  const text = (name: string) => (files[name] ? strFromU8(files[name]) : null);

  const workbookXml = text('xl/workbook.xml');
  const relsXml = text('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) throw new Error('Estrutura .xlsx inválida');

  const date1904 = /<workbookPr\b[^>]*date1904\s*=\s*"(1|true)"/i.test(workbookXml);
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    if (a.Id && a.Target) rels.set(a.Id, resolveTarget(a.Target));
  }

  const shared: string[] = [];
  const sst = text('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) shared.push(m[1] ? richText(m[1]) : '');

  const xfDate: boolean[] = [];
  const styles = text('xl/styles.xml');
  if (styles) {
    const custom = new Map<number, string>();
    for (const m of styles.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
      const a = attrs(m[1]);
      custom.set(Number(a.numFmtId), a.formatCode ?? '');
    }
    const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '';
    for (const m of cellXfs.matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
      const id = Number(attrs(m[1]).numFmtId ?? 0);
      xfDate.push(DATE_IDS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!)));
    }
  }

  const sheets: RawSheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    const rid = a['r:id'] ?? Object.entries(a).find(([k]) => k.endsWith(':id'))?.[1];
    const path = rid ? rels.get(rid) : undefined;
    const xml = path ? text(path) : null;
    const sheet: RawSheet = { name: a.name ?? '', maxRow: 0, maxCol: 0, cells: new Map() };
    sheets.push(sheet);
    if (!xml) continue;
    const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] ?? '';
    for (const c of data.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ca = attrs(c[1]);
      const ref = /^([A-Z]+)(\d+)$/.exec(ca.r ?? '');
      if (!ref) continue;
      const col = colNumber(ref[1]);
      const row = Number(ref[2]);
      const inner = c[2] ?? '';
      const fMatch = /<f\b[^>]*>([\s\S]*?)<\/f>|<f\b[^>]*\/>/.exec(inner);
      const formula = fMatch ? decodeXml(fMatch[1] ?? '') || '(fórmula compartilhada)' : null;
      const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
      const v = vMatch ? decodeXml(vMatch[1]) : null;
      const t = ca.t ?? 'n';
      const isDate = !!xfDate[Number(ca.s ?? 0)];
      let cell: RawCell;
      if (t === 'inlineStr') {
        const s = richText(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
        cell = { kind: s === '' ? 'empty' : 's', value: s === '' ? null : s, formula, isDate: false };
      } else if (v === null) cell = { kind: 'empty', value: null, formula, isDate };
      else if (t === 's') cell = { kind: 's', value: shared[Number(v)] ?? '', formula, isDate: false };
      else if (t === 'str') cell = { kind: 's', value: v, formula, isDate: false };
      else if (t === 'b') cell = { kind: 'b', value: v === '1' || v === 'true', formula, isDate: false };
      else if (t === 'e') cell = { kind: 'e', value: v, formula, isDate: false };
      else if (t === 'd') cell = { kind: 's', value: v, formula, isDate: true };
      else {
        const n = Number(v);
        cell = Number.isFinite(n) ? { kind: 'n', value: n, formula, isDate } : { kind: 'e', value: v, formula, isDate: false };
      }
      if (cell.kind === 'empty' && !cell.formula) continue;
      sheet.cells.set(`${row}:${col}`, cell);
      if (row > sheet.maxRow) sheet.maxRow = row;
      if (col > sheet.maxCol) sheet.maxCol = col;
    }
  }
  return { date1904, sheets };
}
