import { addDays, isEcbDay, makeIsin, msOf, type Rng } from "./random.js";
import type { Security } from "./model.js";

/**
 * Erfundener Markt: Wertpapiere (alle Namen beginnen mit „Fiktiv“, ISINs mit gültiger Prüfziffer, aber erfunden),
 * Tageskurse als geometrische Irrfahrt und EZB-Referenzkurse für USD, CHF und GBP an EZB-Werktagen.
 */

const WORDS = ["Alpenwerk", "Nordlicht", "Kupferberg", "Silberfluss", "Sonnental", "Eisenhut", "Blaufels", "Windmark", "Seeblick", "Talwerk", "Goldach", "Steinbock", "Waldmeister", "Rheinkraft", "Donaublick", "Murtal", "Zirbenholz", "Gletscher", "Morgenrot", "Feldberg"];

interface CountrySpec {
  country: string;
  currency: string;
  suffix: string;
  /** einbehaltene Quellensteuer (fiktiv, angelehnt an übliche Sätze) */
  withholding: string;
}

/** Länder mit hinterlegtem DBA-Satz in der App (src/treaty.ts), damit die Anrechnung exakt prüfbar ist */
const COUNTRIES: CountrySpec[] = [
  { country: "US", currency: "USD", suffix: "Inc.", withholding: "0.15" },
  { country: "DE", currency: "EUR", suffix: "AG", withholding: "0.26375" },
  { country: "FR", currency: "EUR", suffix: "SA", withholding: "0.128" },
  { country: "NL", currency: "EUR", suffix: "NV", withholding: "0.15" },
  { country: "CH", currency: "CHF", suffix: "AG", withholding: "0.35" },
];

const round = (v: number, places: number) => (Math.round(v * 10 ** places) / 10 ** places).toFixed(places);

export function makeUniverse(rng: Rng, stocks: number): Security[] {
  const out: Security[] = [];
  const used = new Set<string>();
  for (let i = 0; i < stocks; i++) {
    const c = COUNTRIES[i % COUNTRIES.length]!;
    const word = `${WORDS[i % WORDS.length]}${i >= WORDS.length ? ` ${Math.floor(i / WORDS.length) + 1}` : ""}`;
    let isin = "";
    do isin = makeIsin(c.country, `9F${String(rng.int(0, 9_999_999)).padStart(7, "0")}`);
    while (used.has(isin));
    used.add(isin);
    const price = 10 + rng.next() * 290;
    const pays = rng.chance(0.75);
    out.push({
      id: isin,
      name: `Fiktiv ${word} ${c.suffix}`,
      symbol: `FK${word.slice(0, 3).toUpperCase()}${i}`,
      assetClass: "STOCK",
      currency: c.currency,
      country: c.country,
      dividendPerYear: pays ? round(price * (0.01 + rng.next() * 0.04), 4) : "0",
      dividendFrequency: c.country === "US" ? 4 : rng.pick([1, 1, 2]),
      withholdingRate: c.withholding,
      startPrice: round(price, 2),
    });
  }
  // ETFs (thesaurierend, ohne Ausschüttung) aus Irland und Luxemburg
  for (let i = 0; i < Math.max(2, Math.floor(stocks / 5)); i++) {
    const country = i % 2 === 0 ? "IE" : "LU";
    const isin = makeIsin(country, `0F${String(rng.int(0, 9_999_999)).padStart(7, "0")}`);
    out.push({ id: isin, name: `Fiktiv Welt-ETF ${i + 1} (Acc)`, symbol: `FKETF${i}`, assetClass: "FUND", currency: "EUR", country, dividendPerYear: "0", dividendFrequency: 1, withholdingRate: "0", startPrice: round(50 + rng.next() * 60, 2) });
  }
  // Krypto (Kürzel statt ISIN, wie bei Trade Republic)
  for (const [sym, name, p] of [["FKC", "Fiktivcoin", 30000], ["FKE", "Fiktivether", 2000]] as const) {
    out.push({ id: sym, name, symbol: sym, assetClass: "CRYPTO", currency: "EUR", country: "", dividendPerYear: "0", dividendFrequency: 1, withholdingRate: "0", startPrice: round(p, 2) });
  }
  // verbriefte Derivate (Optionsscheine, wie bei Trade Republic)
  for (let i = 0; i < 2; i++) {
    const isin = makeIsin("DE", `000F${String(rng.int(0, 99_999)).padStart(5, "0")}`);
    out.push({ id: isin, name: `Fiktiv Turbo ${i === 0 ? "Long" : "Short"} ${i + 1}`, symbol: `FKT${i}`, assetClass: "DERIVATIVE", currency: "EUR", country: "DE", dividendPerYear: "0", dividendFrequency: 1, withholdingRate: "0", startPrice: round(2 + rng.next() * 8, 2) });
  }
  return out;
}

/** Tageskurse je Wertpapier und EZB-Kurse, vom Starttag bis zum Endtag. */
export class Market {
  readonly days: number;
  private readonly prices = new Map<string, Float64Array>();
  private readonly fx = new Map<string, Float64Array>();

  constructor(
    rng: Rng,
    readonly start: string,
    readonly end: string,
    universe: Security[],
  ) {
    this.days = Math.round((msOf(end) - msOf(start)) / 86_400_000) + 1;
    for (const s of universe) {
      const vol = s.assetClass === "CRYPTO" ? 0.04 : s.assetClass === "DERIVATIVE" ? 0.05 : 0.018;
      const a = new Float64Array(this.days);
      let p = Number(s.startPrice);
      for (let d = 0; d < this.days; d++) {
        p = Math.max(p * Math.exp(0.0002 + vol * rng.normal()), s.assetClass === "DERIVATIVE" ? 0.05 : 0.5);
        a[d] = p;
      }
      this.prices.set(s.id, a);
    }
    for (const [ccy, startRate, vol] of [["USD", 1.08, 0.004], ["CHF", 0.95, 0.003], ["GBP", 0.86, 0.003]] as const) {
      const a = new Float64Array(this.days);
      let r: number = startRate;
      for (let d = 0; d < this.days; d++) {
        r = r * Math.exp(vol * rng.normal());
        a[d] = r;
      }
      this.fx.set(ccy, a);
    }
  }

  private index(iso: string): number {
    const i = Math.round((msOf(iso) - msOf(this.start)) / 86_400_000);
    if (i < 0 || i >= this.days) throw new Error(`Tag ${iso} liegt außerhalb des Markts`);
    return i;
  }

  /** Kurs in Handelswährung mit 2 bzw. (Derivate, Krypto) 4 Nachkommastellen */
  price(s: Security, iso: string): string {
    const v = this.prices.get(s.id)![this.index(iso)]!;
    return round(v, s.assetClass === "DERIVATIVE" || s.assetClass === "CRYPTO" ? 4 : 2);
  }

  /** EZB-Referenzkurs (Einheiten Fremdwährung je EUR, 4 Nachkommastellen) an einem EZB-Tag */
  ecb(currency: string, iso: string): string {
    if (!isEcbDay(iso)) throw new Error(`Am ${iso} gibt es keinen EZB-Kurs`);
    return round(this.fx.get(currency)![this.index(iso)]!, 4);
  }

  /** Datei im Format eurofxref-hist.csv der EZB (neueste Zeile oben) */
  ecbHistCsv(): string {
    const lines: string[] = [];
    for (let d = this.end; d >= this.start; d = addDays(d, -1)) {
      if (isEcbDay(d)) lines.push(`${d},${this.ecb("USD", d)},${this.ecb("CHF", d)},${this.ecb("GBP", d)}`);
    }
    return `Date,USD,CHF,GBP\n${lines.join("\n")}\n`;
  }
}
