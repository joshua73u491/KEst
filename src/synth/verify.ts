import { dec, sumOf } from "../decimal.js";
import { parseRateFile } from "../fx.js";
import { combine, emptyHistory, type History, type StoredFile } from "../history.js";
import { isDegiroCsv } from "../import/degiro.js";
import { isIbkrFlexXml } from "../import/ibkrFlex.js";
import type { Unsupported } from "../import/model.js";
import type { Broker } from "../import/readAny.js";
import { isSnapTradeSnapshot } from "../import/snaptrade.js";
import { computeYear, type YearReport } from "../yearReport.js";
import type { Expected, ExpectedYear, SpecialKind, SynthEvent } from "./model.js";

/**
 * Lässt die App einen Datensatz rechnen (Dateien wie beim Import, dann die Jahresauswertung) und vergleicht mit dem
 * Soll-Ergebnis. Abweichungen und unerwartete Hinweise kommen als Liste zurück, dazu die Laufzeiten.
 */

export interface Deviation {
  where: string;
  field: string;
  expected: string;
  actual: string;
}

export interface VerifyResult {
  deviations: Deviation[];
  /** Hinweise „nicht berechnet“ außer den bekannten (Fonds/ETF, fehlendes Einkommen für KZ 857) */
  unexpectedNotes: Unsupported[];
  /** alle Hinweise über alle Jahre, ohne Wiederholungen */
  allNotes: Unsupported[];
  notes: number;
  reports: Record<string, YearReport>;
  ms: { import: number; compute: number };
}

/** Hinweise, die auch ein sauberer Datensatz erzeugt: ETF-Hinweis (KZ 937) und KZ 857 ohne Angabe des Einkommens */
export const isKnownNote = (n: Unsupported) => n.reason.startsWith("Fonds/ETF ") || n.type === "KZ 857";

/** Woran der Hinweis der App zu einem Sonderfall zu erkennen ist (realistische Variante) */
export const SPECIAL_NOTES: Record<Exclude<SpecialKind, "cash" | "card" | "fee">, (n: Unsupported) => boolean> = {
  saveback: (n) => n.type === "CASH/BENEFITS_SAVEBACK",
  split: (n) => n.type === "CORPORATE_ACTION/SPLIT" || n.type === "SnapTrade/SPLIT",
  maturity: (n) => n.type === "CASH/FINAL_MATURITY",
  taxOptimization: (n) => n.type === "CASH/TAX_OPTIMIZATION",
  fundDistribution: (n) => n.reason.startsWith("Ausschüttung des Fonds/ETF"),
  weekendDividend: (n) => n.reason.includes("keinen EZB-Referenzkurs"),
  noTreatyDividend: (n) => n.reason.includes("DBA-Satz für GB"),
  cfd: (n) => n.type === "Trade/CFD",
  fx: (n) => n.type === "Trade/CASH",
  rename: (n) => n.reason.startsWith("Buchung ohne Kurswert"),
};

/** Je Sonderfall: wie oft er vorkommt und wie viele passende Hinweise die App gab */
export function specialCoverage(events: SynthEvent[], notes: Unsupported[]): Array<{ kind: string; events: number; notes: number }> {
  const counts = new Map<string, number>();
  for (const e of events) if (e.special && e.special in SPECIAL_NOTES) counts.set(e.special, (counts.get(e.special) ?? 0) + 1);
  return [...counts].map(([kind, n]) => ({ kind, events: n, notes: notes.filter(SPECIAL_NOTES[kind as keyof typeof SPECIAL_NOTES]).length }));
}

const NUMERIC: Array<keyof ExpectedYear> = [
  "kz994", "kz892", "kz995", "kz896", "kz174", "kz176", "kz863", "kz998", "kz861", "kz857",
  "brokerInterestEur", "dividendsGrossEur", "dividendsCreditableEur", "taxableBaseEur", "tax275Eur", "tax25Eur", "feesEur",
];

function brokerOf(text: string): Broker {
  if (isIbkrFlexXml(text)) return "IBKR";
  if (isDegiroCsv(text)) return "DEGIRO";
  if (isSnapTradeSnapshot(text)) return "SnapTrade";
  return "Trade Republic";
}

/** Werte eines Jahresberichts in der Form des Soll-Ergebnisses */
export function actualYear(r: YearReport): ExpectedYear {
  return {
    kz994: r.kz994.toString(),
    kz892: r.kz892.toString(),
    kz995: r.kz995.toString(),
    kz896: r.kz896.toString(),
    kz174: r.kz174.toString(),
    kz176: r.kz176.toString(),
    kz863: r.kz863.toString(),
    kz998: r.kz998.toString(),
    kz861: r.kz861.toString(),
    kz857: r.kz857.toString(),
    brokerInterestEur: r.brokerInterestEur.toString(),
    dividendsGrossEur: sumOf(r.dividends.map((d) => d.grossEur)).toString(),
    dividendsCreditableEur: sumOf(r.dividends.map((d) => d.creditableEur)).toString(),
    taxableBaseEur: r.taxableBaseEur.toString(),
    tax275Eur: r.tax275Eur.toString(),
    tax25Eur: r.tax25Eur.toString(),
    feesEur: r.feesEur.toString(),
    sales: r.realized.length,
    dividends: r.dividends.length,
    interest: r.interest.length,
  };
}

export function verifyDataset(files: Array<{ name: string; text: string }>, ratesCsv: string, expected: Expected, tolerance = "0.000000001"): VerifyResult {
  const tol = dec(tolerance);
  const t0 = performance.now();
  const stored: StoredFile[] = files.map((f, i) => ({ id: `f${i}`, name: f.name, broker: brokerOf(f.text), importedAt: "2026-11-29T00:00:00.000Z", text: f.text }));
  const history: History = { ...emptyHistory(), files: stored };
  const { data } = combine(history);
  const rates = parseRateFile(ratesCsv);
  const t1 = performance.now();

  const deviations: Deviation[] = [];
  const reports: Record<string, YearReport> = {};
  const seen = new Set<string>();
  const notes: Unsupported[] = [];
  const years = Object.keys(expected.years).sort();
  for (const year of years) {
    const r = computeYear(data, Number(year), { rates });
    reports[year] = r;
    for (const n of r.notComputed) {
      const key = `${n.file ?? ""}|${n.line}|${n.type}|${n.reason}`;
      if (seen.has(key)) continue;
      seen.add(key);
      notes.push(n);
    }
    const want = expected.years[year]!;
    const got = actualYear(r);
    for (const field of NUMERIC) {
      const a = dec(got[field] as string);
      const b = dec(want[field] as string);
      if (a.minus(b).abs().gt(tol)) deviations.push({ where: year, field, expected: b.toString(), actual: a.toString() });
    }
    for (const field of ["sales", "dividends", "interest"] as const) {
      if (got[field] !== want[field]) deviations.push({ where: year, field, expected: String(want[field]), actual: String(got[field]) });
    }
  }
  const t2 = performance.now();

  // offene Positionen und Derivate am Ende
  const last = reports[years[years.length - 1]!];
  if (last) {
    const actual = new Map(last.openPositions.map((p) => [`${p.depot}|${p.isin}`, p]));
    for (const p of expected.positions) {
      const key = `${p.depot}|${p.isin}`;
      const a = actual.get(key);
      actual.delete(key);
      if (!a) {
        deviations.push({ where: `Bestand ${key}`, field: "quantity", expected: p.quantity, actual: "fehlt" });
        continue;
      }
      if (!a.quantity.eq(p.quantity)) deviations.push({ where: `Bestand ${key}`, field: "quantity", expected: p.quantity, actual: a.quantity.toString() });
      if (a.costEur.minus(p.costEur).abs().gt(tol)) deviations.push({ where: `Bestand ${key}`, field: "costEur", expected: p.costEur, actual: a.costEur.toString() });
    }
    for (const [key, a] of actual) deviations.push({ where: `Bestand ${key}`, field: "quantity", expected: "keiner", actual: a.quantity.toString() });

    const derivs = new Map(last.openDerivatives.map((d) => [`${d.depot}|${d.contract}`, d]));
    for (const d of expected.openDerivatives) {
      const key = `${d.depot}|${d.contract}`;
      const a = derivs.get(key);
      derivs.delete(key);
      if (!a || !a.quantity.eq(d.quantity) || a.basisEur.minus(d.basisEur).abs().gt(tol)) {
        deviations.push({ where: `Derivat ${key}`, field: "quantity/basisEur", expected: `${d.quantity} / ${d.basisEur}`, actual: a ? `${a.quantity.toString()} / ${a.basisEur.toString()}` : "fehlt" });
      }
    }
    for (const [key, a] of derivs) deviations.push({ where: `Derivat ${key}`, field: "quantity", expected: "keiner", actual: a.quantity.toString() });
  }

  return { deviations, unexpectedNotes: notes.filter((n) => !isKnownNote(n)), allNotes: notes, notes: notes.length, reports, ms: { import: t1 - t0, compute: t2 - t1 } };
}
