import Decimal from 'decimal.js';
import { D, parseRate } from './decimal';
import { MESES, formatDateBR } from './dates';

export { formatDateBR };

const NBSP = ' ';

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** Número decimal → "1.234,56" (arredondamento comercial, meio para longe do zero). */
export function formatNumberBR(value: string | number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || value === '') return '';
  const dec = new D(String(value)).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  const neg = dec.isNegative() && !dec.isZero();
  const [i, f] = dec.abs().toFixed(decimals).split('.');
  return `${neg ? '-' : ''}${groupThousands(i)}${f ? `,${f}` : ''}`;
}

/** "R$ 1.234,56" */
export function formatBRL(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const s = formatNumberBR(value, 2);
  return s.startsWith('-') ? `-R$${NBSP}${s.slice(1)}` : `R$${NBSP}${s}`;
}

/** 0,1975 → "19,7%" (casas configuráveis). */
export function formatPercent(fraction: string | number | null | undefined, decimals = 1): string {
  if (fraction === null || fraction === undefined || fraction === '') return '';
  const pct = new D(String(fraction)).times(100);
  return `${formatNumberBR(pct.toFixed(), decimals)}%`;
}

/** Taxa armazenada ("0.268" ou "1/12") → "26,80%" ou "8,3333% (1/12)". */
export function formatRate(rate: string): string {
  const value = parseRate(rate);
  const isFraction = rate.includes('/');
  const pct = formatPercent(value.toFixed(), isFraction ? 4 : 2);
  return isFraction ? `${pct} (${rate.replace(/\s+/g, '')})` : pct;
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return groupThousands(String(Math.trunc(Math.abs(value)))).replace(/^/, value < 0 ? '-' : '');
}

/** "2026-11" → "novembro/2026" */
export function formatCompetencia(comp: string | null | undefined): string {
  if (!comp) return '';
  const m = /^(\d{4})-(\d{2})$/.exec(comp);
  if (!m) return comp;
  return `${MESES[Number(m[2]) - 1]}/${m[1]}`;
}

export function isValidCompetencia(comp: unknown): comp is string {
  if (typeof comp !== 'string') return false;
  const m = /^(\d{4})-(\d{2})$/.exec(comp);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[1]) >= 1950 && Number(m[1]) <= 2200;
}

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Normaliza rótulos e cabeçalhos para comparação: minúsculas, sem acento, espaços simples. */
export function normalizeLabel(s: string): string {
  return stripAccents(String(s)).toLowerCase().replace(/[‘’'"`´]/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Extrai competências de um texto: "Competência: Novembro/2026", "nov/2026", "11/2026", "2026-11".
 * Retorna todas as encontradas (para detectar ambiguidade).
 */
export function extractCompetencias(text: string): string[] {
  const out = new Set<string>();
  const norm = normalizeLabel(text);
  const nomes = MESES.map((m) => stripAccents(m));
  const reNome = /\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b\s*(?:\/|de|-)?\s*(\d{4})/g;
  for (const m of norm.matchAll(reNome)) {
    const idx = nomes.findIndex((n) => n === m[1] || n.startsWith(m[1]));
    if (idx >= 0) out.add(`${m[2]}-${String(idx + 1).padStart(2, '0')}`);
  }
  for (const m of norm.matchAll(/\b(0?[1-9]|1[0-2])\/(\d{4})\b/g)) {
    out.add(`${m[2]}-${m[1].padStart(2, '0')}`);
  }
  for (const m of norm.matchAll(/\b(\d{4})-(0[1-9]|1[0-2])\b/g)) {
    out.add(`${m[1]}-${m[2]}`);
  }
  return [...out].filter(isValidCompetencia);
}

/**
 * Lê números no padrão brasileiro ou internacional: "R$ 1.234,56", "1234,56", "1.234", "1234.56", "(10,00)".
 * Retorna string decimal canônica ou null.
 */
export function parseNumberBR(text: string): string | null {
  let s = String(text).trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/R\$|\s| /g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  let canonical: string;
  if (hasComma && hasDot) {
    // O separador que aparece por último é o decimal.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) canonical = s.replace(/\./g, '').replace(',', '.');
    else canonical = s.replace(/,/g, '');
  } else if (hasComma) {
    if ((s.match(/,/g) ?? []).length > 1) return null;
    canonical = s.replace(',', '.');
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) canonical = s.replace(/\./g, '');
    else if ((s.match(/\./g) ?? []).length > 1) return null;
    else canonical = s;
  } else canonical = s;
  if (!/^\d*\.?\d+$|^\d+\.?$/.test(canonical)) return null;
  const dec = new D(canonical);
  return (negative ? dec.negated() : dec).toFixed();
}

/**
 * Lê percentuais: "26,8%" → "0.268"; "1/12" → "1/12"; número sem % é tratado como fração (0,268).
 * Retorna a taxa no formato de armazenamento (decimal ou fração).
 */
export function parsePercentBR(text: string): string | null {
  const s = String(text).trim();
  if (!s) return null;
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(s);
  if (frac && Number(frac[2]) > 0) return `${Number(frac[1])}/${Number(frac[2])}`;
  if (s.endsWith('%')) {
    const n = parseNumberBR(s.slice(0, -1));
    return n === null ? null : new D(n).div(100).toFixed();
  }
  return parseNumberBR(s);
}
