import { Market, makeUniverse } from "./market.js";
import type { Expected, Security, SynthBroker, SynthEvent } from "./model.js";
import { expectedOf } from "./oracle.js";
import { nextEcbDay, Rng } from "./random.js";
import { renderDegiro, type DegiroLanguage, DEGIRO_LANGUAGES } from "./render/degiro.js";
import { renderIbkr } from "./render/ibkr.js";
import { renderSnapTrade } from "./render/snaptrade.js";
import { renderTr, TR_DIALECTS, type TrDialect } from "./render/tr.js";
import type { RenderedFile } from "./render/util.js";
import { DEPOT, simulate } from "./simulate.js";

/**
 * Ein erfundener Datensatz: Universum, Ereignisse (kanonisch), Soll-Ergebnis, EZB-Kurse und die Dateien je Broker.
 * Derselbe Seed ergibt byte-gleiche Dateien.
 */

export type Size = "S" | "M" | "L" | "XL";

/** Umfang je Größe: Jahre, Ausführungen je Broker und Jahr, Aktien im Universum */
export const SIZES: Record<Size, { years: number; tradesPerYear: number; stocks: number }> = {
  S: { years: 2, tradesPerYear: 60, stocks: 15 },
  M: { years: 5, tradesPerYear: 300, stocks: 30 },
  L: { years: 10, tradesPerYear: 1500, stocks: 60 },
  XL: { years: 20, tradesPerYear: 6000, stocks: 120 },
};

export const ALL_BROKERS: SynthBroker[] = ["tr", "ibkr", "degiro", "snaptrade"];

export interface DatasetSpec {
  size: Size;
  seed: number;
  variant: "clean" | "realistic";
  brokers?: SynthBroker[];
  /** letzter Tag (JJJJ-MM-TT); fest, damit die Daten nicht vom heutigen Datum abhängen */
  end?: string;
  trDialect?: TrDialect;
  degiroLanguage?: DegiroLanguage;
  /** IBKR: zusätzlich Zusammenfassungen je Auftrag (Detailstufe ORDER) */
  ibkrOrderRows?: boolean;
}

export interface Dataset {
  name: string;
  spec: Required<DatasetSpec>;
  period: { start: string; end: string };
  universe: Security[];
  events: SynthEvent[];
  expected: Expected;
  ratesCsv: string;
  files: RenderedFile[];
}

export const DEFAULT_END = "2026-11-27";

export function datasetName(spec: DatasetSpec): string {
  return `${spec.size}-${spec.variant}-s${spec.seed}`;
}

export function buildDataset(input: DatasetSpec): Dataset {
  const spec: Required<DatasetSpec> = {
    brokers: ALL_BROKERS,
    end: DEFAULT_END,
    trDialect: TR_DIALECTS[input.seed % TR_DIALECTS.length]!,
    degiroLanguage: DEGIRO_LANGUAGES[input.seed % DEGIRO_LANGUAGES.length]!,
    ibkrOrderRows: false,
    ...input,
  };
  const size = SIZES[spec.size];
  const start = nextEcbDay(`${Number(spec.end.slice(0, 4)) - size.years + 1}-01-01`);
  const period = { start, end: spec.end };

  const universe = makeUniverse(new Rng(spec.seed), size.stocks);
  const market = new Market(new Rng(spec.seed + 1_000_003), start, spec.end, universe);
  const securities = new Map(universe.map((s) => [s.id, s]));
  const ctx = { securities, market };

  const events: SynthEvent[] = [];
  const files: RenderedFile[] = [];
  spec.brokers.forEach((broker) => {
    const index = ALL_BROKERS.indexOf(broker);
    const rng = new Rng(spec.seed * 7919 + 101 * (index + 1));
    const own = simulate(rng, market, universe, { broker, start, end: spec.end, tradesPerYear: size.tradesPerYear, variant: spec.variant, idPrefix: broker });
    for (const e of own) events.push(e);
    if (broker === "tr") files.push(renderTr(own, ctx, spec.trDialect, spec.variant === "realistic"));
    else if (broker === "ibkr") files.push(...renderIbkr(own, ctx, period, { orderRows: spec.ibkrOrderRows }));
    else if (broker === "degiro") files.push(...renderDegiro(own, ctx, spec.degiroLanguage));
    else files.push(renderSnapTrade(own, ctx, `${spec.end}T18:00:00.000Z`));
  });
  events.sort((a, b) => a.datetime.localeCompare(b.datetime) || a.id.localeCompare(b.id));

  return {
    name: datasetName(spec),
    spec,
    period,
    universe,
    events,
    expected: expectedOf(events, universe, period, spec.variant === "clean"),
    ratesCsv: market.ecbHistCsv(),
    files,
  };
}

/** Kurzbeschreibung für manifest.json */
export function manifestOf(ds: Dataset, fileInfo: Array<{ name: string; rows: number; bytes: number; sha256: string }>) {
  const count = (pred: (e: SynthEvent) => boolean) => ds.events.filter(pred).length;
  return {
    format: "kest-synth",
    version: 1,
    hinweis:
      "Erfundene Testdaten. Alle Wertpapiernamen beginnen mit „Fiktiv“, alle ISINs sind erfunden (gültige Prüfziffer, Kennung 9F…, 0F… bzw. 000F…), Kurse und Wechselkurse sind simuliert. Keine echten Personen, Konten oder Marktdaten.",
    name: ds.name,
    size: ds.spec.size,
    seed: ds.spec.seed,
    variant: ds.spec.variant,
    period: ds.period,
    brokers: ds.spec.brokers.map((b) => ({ broker: b, depot: DEPOT[b] })),
    formats: {
      tr: `Transaktionsexport, Variante ${ds.spec.trDialect}`,
      ibkr: `Activity Flex Query XML, eine Datei je Jahr${ds.spec.ibkrOrderRows ? ", mit Zusammenfassungen je Auftrag" : ""}`,
      degiro: `Transaktionen und Kontoübersicht, Sprache ${ds.spec.degiroLanguage}`,
      snaptrade: "Abruf als JSON (wie npm run sync -- --snaptrade)",
    },
    settings: ds.expected.settings,
    exact: ds.expected.exact,
    counts: {
      events: ds.events.length,
      trades: count((e) => e.kind === "trade"),
      dividends: count((e) => e.kind === "dividend"),
      interest: count((e) => e.kind === "interest"),
      other: count((e) => e.kind === "other"),
      specials: ds.expected.specials,
      securities: ds.universe.length,
    },
    files: [
      { name: "events.jsonl", role: "Ereignisse, eine JSON-Zeile je Buchung (kanonisches Format, src/synth/model.ts)" },
      { name: "expected.json", role: "Soll-Ergebnis je Jahr, offene Positionen (src/synth/oracle.ts)" },
      { name: "universe.json", role: "Wertpapiere des Datensatzes" },
      { name: "ezb-kurse.csv", role: "EZB-Referenzkurse im Format eurofxref-hist.csv" },
      ...fileInfo.map((f) => ({ ...f, role: "Brokerdatei" })),
    ],
  };
}
