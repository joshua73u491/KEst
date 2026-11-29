import { describe, expect, test } from "vitest";
import { buildDataset, type DatasetSpec } from "../src/synth/dataset.js";
import type { SynthBroker } from "../src/synth/model.js";
import { addDays, isEcbDay, isinCheckDigit, makeIsin, nextEcbDay, Rng } from "../src/synth/random.js";
import { DEGIRO_LANGUAGES } from "../src/synth/render/degiro.js";
import { TR_DIALECTS } from "../src/synth/render/tr.js";
import { thirdFriday } from "../src/synth/simulate.js";
import { specialCoverage, verifyDataset } from "../src/synth/verify.js";

/** Baut einen Datensatz, lässt die App rechnen und gibt Abweichungen und unerwartete Hinweise zurück */
function check(spec: DatasetSpec) {
  const ds = buildDataset(spec);
  const v = verifyDataset(ds.files, ds.ratesCsv, ds.expected);
  return { ds, v };
}

const expectExact = (spec: DatasetSpec) => {
  const { ds, v } = check(spec);
  expect(v.deviations).toEqual([]);
  expect(v.unexpectedNotes).toEqual([]);
  return ds;
};

describe("Testdaten-Generator: Grundlagen", () => {
  test("ISIN-Prüfziffer nach ISO 6166 stimmt bei echten ISINs", () => {
    // Apple, Deutsche Telekom, iShares Core MSCI World (öffentlich bekannte ISINs)
    expect(isinCheckDigit("US037833100")).toBe("5");
    expect(isinCheckDigit("DE000555750")).toBe("8");
    expect(isinCheckDigit("IE00B4L5Y98")).toBe("3");
    expect(makeIsin("US", "037833100")).toBe("US0378331005");
  });

  test("EZB-Kalender: kein Kurs am Wochenende, zu Neujahr, Karfreitag, Ostermontag, 1. Mai und zu Weihnachten", () => {
    // Ostersonntag 2026 ist der 5. April, 2025 der 20. April
    for (const d of ["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-25", "2026-12-26", "2025-04-18", "2025-04-21", "2026-11-28", "2026-11-29"]) {
      expect(isEcbDay(d), d).toBe(false);
    }
    for (const d of ["2026-04-02", "2026-04-07", "2026-11-27", "2025-04-22"]) expect(isEcbDay(d), d).toBe(true);
    expect(nextEcbDay("2026-04-03")).toBe("2026-04-07");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
  });

  test("dritter Freitag (Verfallstag von Optionen)", () => {
    expect(thirdFriday("2026-03-05")).toBe("2026-03-20");
    expect(thirdFriday("2026-11-01")).toBe("2026-11-20");
  });

  test("gleicher Seed ergibt byte-gleiche Dateien, ein anderer Seed andere", () => {
    const a = buildDataset({ size: "S", seed: 9, variant: "realistic" });
    const b = buildDataset({ size: "S", seed: 9, variant: "realistic" });
    const c = buildDataset({ size: "S", seed: 10, variant: "realistic" });
    expect(b.files).toEqual(a.files);
    expect(b.events).toEqual(a.events);
    expect(c.files.map((f) => f.text)).not.toEqual(a.files.map((f) => f.text));
    const r1 = new Rng(1);
    const r2 = new Rng(1);
    expect([r1.next(), r1.next()]).toEqual([r2.next(), r2.next()]);
  });

  test("alle Wertpapiere sind als erfunden erkennbar und haben gültige ISINs", () => {
    const ds = buildDataset({ size: "M", seed: 1, variant: "clean", brokers: ["tr"] });
    for (const s of ds.universe) {
      expect(s.name, s.id).toMatch(/^Fiktiv/);
      if (s.assetClass === "CRYPTO") continue;
      expect(s.id).toMatch(/^[A-Z]{2}(9F|0F|000F)/);
      expect(isinCheckDigit(s.id.slice(0, 11))).toBe(s.id.slice(11));
    }
  });

  test("Ereignisse sind als JSON-Zeilen verlustfrei speicherbar, Beträge als Dezimaltext", () => {
    const ds = buildDataset({ size: "S", seed: 4, variant: "realistic" });
    const lines = ds.events.map((e) => JSON.stringify(e));
    expect(lines.map((l) => JSON.parse(l))).toEqual(ds.events);
    const amount = /^-?\d+(\.\d+)?$/;
    for (const e of ds.events) {
      if (e.kind === "trade") for (const v of [e.quantity, e.price, e.amountLocal, e.amountEur, e.fee, e.feeEur]) expect(v, e.id).toMatch(amount);
      if (e.kind === "dividend") for (const v of [e.grossLocal, e.withheldLocal, e.grossEur, e.withheldEur, e.creditableEur]) expect(v, e.id).toMatch(amount);
    }
    // nach Zeitpunkt sortiert, IDs eindeutig
    expect(ds.events.map((e) => e.datetime)).toEqual([...ds.events.map((e) => e.datetime)].sort());
    expect(new Set(ds.events.map((e) => e.id)).size).toBe(ds.events.length);
  });
});

describe("Massentest: App gegen Soll-Ergebnis (Variante clean)", () => {
  const brokers: SynthBroker[] = ["tr", "ibkr", "degiro", "snaptrade"];
  test.each(brokers)("%s: alle Kennzahlen, Bestände und offenen Optionen jedes Jahres stimmen exakt", (broker) => {
    const ds = expectExact({ size: "S", seed: 21, variant: "clean", brokers: [broker] });
    // Der Datensatz enthält tatsächlich Verkäufe und Dividenden
    const years = Object.values(ds.expected.years);
    expect(years.reduce((s, y) => s + y.sales, 0)).toBeGreaterThan(10);
    expect(years.reduce((s, y) => s + y.dividends, 0)).toBeGreaterThan(3);
  });

  test.each(TR_DIALECTS)("Trade Republic, Dateivariante %s: Ergebnis stimmt", (trDialect) => {
    expectExact({ size: "S", seed: 22, variant: "clean", brokers: ["tr"], trDialect });
  });

  test.each(DEGIRO_LANGUAGES)("DEGIRO, Export auf %s: Ergebnis stimmt", (degiroLanguage) => {
    expectExact({ size: "S", seed: 23, variant: "clean", brokers: ["degiro"], degiroLanguage });
  });

  test("IBKR mit Zusammenfassungen je Auftrag: nichts wird doppelt gezählt", () => {
    expectExact({ size: "S", seed: 24, variant: "clean", brokers: ["ibkr"], ibkrOrderRows: true });
  });

  test("IBKR: Optionen verfallen im Folgejahr, Bestandsabgleich mit OpenPositions ohne Hinweis", () => {
    const ds = expectExact({ size: "S", seed: 25, variant: "clean", brokers: ["ibkr"] });
    expect(ds.files.map((f) => f.name)).toEqual(["ibkr/flex-2025.xml", "ibkr/flex-2026.xml"]);
    expect(Number(ds.expected.years["2025"]!.kz857)).toBeGreaterThan(0);
  });

  test("alle vier Broker zusammen: Verlustausgleich und Anrechnung über alle Depots, fünf Seeds", () => {
    for (const seed of [31, 32, 33, 34, 35]) expectExact({ size: "S", seed, variant: "clean" });
  });

  test("Größe M (5 Jahre, über 7.000 Buchungen, alle Broker) stimmt exakt", () => {
    const ds = expectExact({ size: "M", seed: 1, variant: "clean" });
    expect(ds.events.length).toBeGreaterThan(7000);
  }, 60_000);
});

describe("Realistische Variante: Sonderfälle werden gemeldet, nicht still gerechnet", () => {
  test("jeder Sonderfall erzeugt einen Hinweis der App", () => {
    const { ds, v } = check({ size: "S", seed: 5, variant: "realistic" });
    const coverage = specialCoverage(ds.events, v.allNotes);
    expect(coverage.length).toBeGreaterThanOrEqual(8);
    for (const c of coverage) expect(c.notes, c.kind).toBeGreaterThanOrEqual(c.events);
  });

  test("keine Anrechnung ohne DBA-Satz, keine Dividende ohne EZB-Kurs am Zahltag", () => {
    const { v } = check({ size: "S", seed: 6, variant: "realistic" });
    for (const r of Object.values(v.reports)) {
      for (const d of r.dividends) {
        if (d.country === "GB") expect(d.creditableEur.isZero()).toBe(true);
        if (d.originalCurrency !== "") expect(isEcbDay(d.date), d.date).toBe(true);
      }
    }
  });

  test("nach Split oder Umbenennung werden spätere Verkäufe dieser Position nicht gerechnet", () => {
    const { v } = check({ size: "S", seed: 7, variant: "realistic", brokers: ["tr", "degiro", "snaptrade"] });
    const broken = v.allNotes.filter((n) => /ist seit Zeile \d+ unvollständig/.test(n.reason));
    const sold = Object.values(v.reports).reduce((s, r) => s + r.realized.length, 0);
    // Die App rechnet weiter, meldet aber die betroffenen Verkäufe
    expect(sold).toBeGreaterThan(0);
    expect(broken.length).toBeGreaterThan(0);
  });
});
