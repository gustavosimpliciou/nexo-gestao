import Decimal from 'decimal.js';

/**
 * Aritmética decimal usada em todos os cálculos de custo.
 * 40 dígitos significativos preservam frações como 1/12 e 1/9 nos valores intermediários;
 * o arredondamento para centavos acontece apenas na apresentação.
 */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const ZERO = new D(0);

/** Converte uma taxa armazenada como decimal ("0.268") ou fração ("1/12") para Decimal. */
export function parseRate(value: string | number): Dec {
  const s = String(value).trim();
  const frac = /^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) {
    const den = new D(frac[2]);
    if (den.isZero()) throw new Error(`Fração inválida: ${s}`);
    return new D(frac[1]).div(den);
  }
  return new D(s);
}

export function isValidRate(value: string): boolean {
  try {
    const r = parseRate(value);
    return r.isFinite() && !r.isNegative();
  } catch {
    return false;
  }
}

/** Valor monetário/numérico armazenado como texto decimal. Vazio vale zero, como em SUM do Excel. */
export function money(value: string | number | null | undefined): Dec {
  if (value === null || value === undefined || value === '') return ZERO;
  return new D(String(value));
}

/** Serializa com precisão suficiente para transporte (o arredondamento de exibição fica no cliente). */
export function ser(value: Dec): string {
  return value.toDecimalPlaces(12, Decimal.ROUND_HALF_UP).toFixed();
}

/** Divisão com o comportamento de IFERROR(x/y; 0) da planilha. */
export function safeDiv(a: Dec, b: Dec): Dec {
  return b.isZero() ? ZERO : a.div(b);
}

/**
 * Representa uma taxa vinda do Excel (double) de forma exata quando ela corresponde a uma
 * fração simples 1/n — a planilha guarda 1/12 como 0,0833333333333333.
 */
export function rateFromNumber(n: number): string {
  for (let den = 2; den <= 400; den++) {
    if (Math.abs(n - 1 / den) < 1e-12) return `1/${den}`;
  }
  return new D(String(n)).toFixed();
}
