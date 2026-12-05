/**
 * Datas civis (sem fuso horário).
 *
 * Toda data de negócio é uma string ISO "AAAA-MM-DD". A aritmética usa o número
 * de dias desde 1970-01-01 calculado em UTC, de modo que nenhuma conversão de
 * fuso horário possa deslocar o dia. As funções makeDate e edate reproduzem as
 * funções DATE e EDATE do Excel, inclusive nos casos de fim de mês e de ano bissexto.
 */
export type ISODate = string;

const DAY_MS = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseISO(iso: string): { y: number; m: number; d: number } {
  const m = ISO_RE.exec(iso);
  if (!m) throw new Error(`Data inválida: ${iso}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') return false;
  const m = ISO_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= daysInMonth(y, mo);
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function utcMs(y: number, m: number, d: number): number {
  const dt = new Date(0);
  // setUTCFullYear evita a regra do JavaScript que trata anos 0–99 como 1900–1999.
  dt.setUTCFullYear(y, m - 1, d);
  dt.setUTCHours(0, 0, 0, 0);
  return dt.getTime();
}

export function toDayNumber(iso: ISODate): number {
  const { y, m, d } = parseISO(iso);
  return Math.round(utcMs(y, m, d) / DAY_MS);
}

export function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * DAY_MS);
  const y = dt.getUTCFullYear();
  const m = dt.getUTCMonth() + 1;
  const d = dt.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Equivalente a DATE(ano; mês; dia) do Excel: meses e dias excedentes avançam o calendário (DATE(2025;2;29) = 01/03/2025). */
export function makeDate(y: number, m: number, d: number): ISODate {
  return fromDayNumber(Math.round(utcMs(y, m, d) / DAY_MS));
}

/** Equivalente a EDATE(data; meses) do Excel: o dia é limitado ao último dia do mês de destino (EDATE(29/02/2024;12) = 28/02/2025). */
export function edate(iso: ISODate, months: number): ISODate {
  const { y, m, d } = parseISO(iso);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const td = Math.min(d, daysInMonth(ty, tm));
  return makeDate(ty, tm, td);
}

/** Equivalente a EOMONTH(data; meses) do Excel. */
export function eomonth(iso: ISODate, months = 0): ISODate {
  const { y, m } = parseISO(iso);
  const total = y * 12 + (m - 1) + months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  return makeDate(ty, tm, daysInMonth(ty, tm));
}

export function addDays(iso: ISODate, n: number): ISODate {
  return fromDayNumber(toDayNumber(iso) + n);
}

/** a − b em dias. */
export function diffDays(a: ISODate, b: ISODate): number {
  return toDayNumber(a) - toDayNumber(b);
}

export function yearOf(iso: ISODate): number {
  return parseISO(iso).y;
}

/** Data civil de "hoje" no fuso da empresa (padrão: Brasília). */
export function todayIn(timeZone = 'America/Sao_Paulo', now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Número de série do Excel (sistema 1900) → data civil. 25569 = 01/01/1970. */
export function excelSerialToISO(serial: number, date1904 = false): ISODate {
  const whole = Math.floor(serial + 1e-9);
  const offset = date1904 ? 24107 : 25569;
  // O Excel considera 29/02/1900 como válido (série 60); séries anteriores ficam 1 dia deslocadas.
  const adjusted = !date1904 && whole < 61 ? whole + 1 : whole;
  return fromDayNumber(adjusted - offset);
}

export function isoToExcelSerial(iso: ISODate): number {
  return toDayNumber(iso) + 25569;
}

export function formatDateBR(iso: ISODate | null | undefined): string {
  if (!iso) return '';
  const { y, m, d } = parseISO(iso);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

/** Aceita dd/mm/aaaa, d/m/aaaa, dd-mm-aaaa, dd.mm.aaaa e AAAA-MM-DD. Retorna null se inválida. */
export function parseDateBR(text: string): ISODate | null {
  const s = text.trim();
  if (isValidISODate(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (!m) return null;
  let y = Number(m[3]);
  if (m[3].length === 2) y += y >= 70 ? 1900 : 2000;
  const iso = `${String(y).padStart(4, '0')}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isValidISODate(iso) ? iso : null;
}

export const MESES = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

export const MESES_ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'] as const;
