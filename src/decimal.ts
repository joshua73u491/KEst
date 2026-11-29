import Decimal from "decimal.js";

/** Rechnet mit 40 signifikanten Stellen; gerundet wird erst im Bericht. */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;
export type DecInput = string | number | Dec;

export const dec = (v: DecInput): Dec => new D(v);
export const ZERO = dec(0);

/**
 * Summe beliebig vieler Beträge, der Reihe nach addiert (wie `D.sum`). Ohne Spread-Argumente: Ab etwa 120.000 Werten
 * bricht `D.sum(ZERO, ...werte)` mit „Maximum call stack size exceeded“ ab.
 */
export function sumOf(values: Iterable<DecInput>): Dec {
  let total = ZERO;
  for (const v of values) total = total.plus(v);
  return total;
}
