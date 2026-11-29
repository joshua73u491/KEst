import { dec, D, ZERO, type Dec } from "../decimal.js";
import { dividendTreatyRate } from "../treaty.js";
import type { Market } from "./market.js";
import type { DividendEvent, OtherEvent, Security, SpecialKind, SynthBroker, SynthEvent, TradeEvent } from "./model.js";
import { addDays, isEcbDay, makeIsin, msOf, nextEcbDay, type Rng } from "./random.js";

/**
 * Simuliert den Verlauf eines Depots bei einem Broker: Käufe (bei Trade Republic auch Bruchstücke und Krypto),
 * Teil- und Komplettverkäufe, Dividenden mit Quellensteuer, Zinsen, Geldbewegungen, bei IBKR auch Stillhalter-Puts,
 * die wertlos verfallen. Nie wird mehr verkauft als vorhanden. Beträge in EUR folgen der Regel des Brokers
 * (EStR 2000 Rz 6201c), siehe `TradeEvent.amountEur`.
 *
 * Die Variante „realistic“ mischt Sonderfälle aus echten Exporten bei (Saveback, Split, Fälligkeit, Steueroptimierung,
 * Fondsausschüttung, Umbenennung, CFD, Devisentausch, Dividende am Wochenende oder aus einem Land ohne DBA-Satz).
 * Sie sind nicht exakt prüfbar; die App muss jeden davon melden statt still zu rechnen.
 */

export interface SimOptions {
  broker: SynthBroker;
  start: string;
  end: string;
  tradesPerYear: number;
  variant: "clean" | "realistic";
  /** Präfix der IDs, damit mehrere Broker in einem Datensatz eindeutig bleiben */
  idPrefix: string;
}

/** Depotname, wie ihn die App aus der Datei ableitet */
export const DEPOT: Record<SynthBroker, string> = {
  tr: "TR",
  ibkr: "IBKR U9000001",
  degiro: "DEGIRO",
  snaptrade: "SnapTrade Fiktiv Depot ****4711",
};

const r2 = (v: Dec) => v.toDecimalPlaces(2);
const s = (v: Dec) => v.toString();
const pad = (n: number) => String(n).padStart(2, "0");

/** Welche Wertpapiere ein Broker handelt (Krypto und verbriefte Derivate nur bei Trade Republic) */
function tradable(broker: SynthBroker, u: Security[]): Security[] {
  if (broker === "tr") return u.filter((x) => x.assetClass !== "OPTION");
  return u.filter((x) => x.assetClass === "STOCK" || x.assetClass === "FUND");
}

/** Mindestbetrag einer Dividende in Handelswährung: kleinere Beträge runden bei Trade Republic in EUR auf 0,00 */
const MIN_DIVIDEND = dec("1");

export function simulate(rng: Rng, market: Market, universe: Security[], o: SimOptions): SynthEvent[] {
  const depot = DEPOT[o.broker];
  const events: SynthEvent[] = [];
  const holdings = new Map<string, Dec>();
  const secs = tradable(o.broker, universe);
  const byId = new Map(universe.map((x) => [x.id, x]));
  let seq = 0;
  const id = () => `${o.idPrefix}${String(++seq).padStart(8, "0")}`;
  let conid = 600_000_000;
  const lastStamp = new Map<string, { date: string; secs: number }>();

  // Handelstage: nur EZB-Tage (Fremdwährung braucht einen Referenzkurs am Handelstag)
  const days: string[] = [];
  for (let d = o.start; d <= o.end; d = addDays(d, 1)) if (isEcbDay(d)) days.push(d);
  const perDay = o.tradesPerYear / 252;

  /**
   * Zeitstempel je Wertpapier streng steigend in der Reihenfolge der Simulation, damit die Reihenfolge im Bestand
   * feststeht (ein Verkauf nach einem Kauf desselben Tages steht auch in der Datei danach). DEGIRO exportiert nur
   * Stunde und Minute, dort steigt er daher um ganze Minuten.
   */
  const minuteOnly = o.broker === "degiro";
  const stamp = (date: string, secId: string) => {
    let secs = rng.int(9, 17) * 3600 + rng.int(0, 59) * 60 + (minuteOnly ? 0 : rng.int(0, 59));
    const last = lastStamp.get(secId);
    if (last !== undefined && last.date === date && secs <= last.secs) secs = last.secs + (minuteOnly ? 60 * rng.int(1, 20) : rng.int(1, 900));
    if (secs >= 86_400) throw new Error(`Zu viele Ausführungen von ${secId} am ${date}`);
    lastStamp.set(secId, { date, secs });
    return `${date}T${pad(Math.floor(secs / 3600))}:${pad(Math.floor(secs / 60) % 60)}:${pad(secs % 60)}`;
  };

  const fxOf = (ccy: string, date: string) => (ccy === "EUR" ? null : dec(market.ecb(ccy, date)));

  function trade(sec: Security, side: "buy" | "sell", date: string, quantity: Dec): TradeEvent {
    const datetime = stamp(date, sec.id);
    const localPrice = dec(market.price(sec, date));
    const ecb = fxOf(sec.currency, date);
    let currency = sec.currency;
    let price = localPrice;
    let amountLocal = r2(quantity.times(price));
    let fee = dec("1");
    let feeCurrency = "EUR";
    let amountEur: Dec;
    let feeEur = fee;
    let brokerFxRate = "";
    if (o.broker === "tr") {
      // Trade Republic handelt in EUR (Umrechnung durch den Broker); es zählt der EUR-Betrag aus dem Export
      if (ecb) price = localPrice.div(ecb).toDecimalPlaces(2);
      currency = "EUR";
      amountLocal = r2(quantity.times(price));
      amountEur = amountLocal;
    } else if (o.broker === "ibkr") {
      // IBKR: Kommission 0,05 %, mindestens 1 in Handelswährung; Umrechnung zum EZB-Kurs am Handelstag
      fee = r2(D.max(dec("1"), amountLocal.times("0.0005")));
      feeCurrency = sec.currency;
      amountEur = ecb ? amountLocal.div(ecb) : amountLocal;
      feeEur = ecb ? fee.div(ecb) : fee;
    } else if (o.broker === "degiro") {
      if (ecb) {
        // AutoFX: DEGIRO tauscht beim Handel um; es zählt der EUR-Wert laut Export, AutoFX-Gebühr 0,25 %, mindestens
        // 0,01 EUR (eine Gebühr von 0,00 sähe in der Datei aus wie ein Handel ohne AutoFX)
        brokerFxRate = s(ecb);
        amountEur = r2(amountLocal.div(ecb));
        fee = dec("1").plus(D.max(dec("0.01"), r2(amountEur.times("0.0025"))));
        feeEur = fee;
      } else amountEur = amountLocal;
    } else {
      // SnapTrade: Kurswert = Stück × Kurs (ungerundet, wie die App ihn bildet); Fremdwährung zum EZB-Kurs
      amountLocal = quantity.times(price);
      fee = ZERO;
      feeEur = ZERO;
      amountEur = ecb ? amountLocal.div(ecb) : amountLocal;
    }
    return {
      kind: "trade",
      id: id(),
      broker: o.broker,
      depot,
      date,
      datetime,
      securityId: sec.id,
      side,
      quantity: s(quantity),
      price: s(price),
      currency,
      amountLocal: s(amountLocal),
      fee: s(fee),
      feeCurrency,
      amountEur: s(amountEur),
      feeEur: s(feeEur),
      brokerFxRate,
      orderId: rng.uuid(),
    };
  }

  /** Nachkommastellen der Stückzahl: Krypto 6, Bruchstücke bei Trade Republic 4, sonst ganze Stück */
  const qtyPlaces = (sec: Security) => (sec.assetClass === "CRYPTO" ? 6 : o.broker === "tr" ? 4 : 0);

  function maybeTrade(date: string) {
    const held = [...holdings.entries()].filter(([, q]) => q.gt(0));
    if (held.length > 0 && rng.chance(0.38)) {
      const [secId, q] = rng.pick(held);
      const sec = byId.get(secId)!;
      let qty = rng.chance(0.3) ? q : q.times(dec(String(0.2 + rng.next() * 0.6))).toDecimalPlaces(qtyPlaces(sec), D.ROUND_DOWN);
      if (qty.lte(0)) qty = q;
      events.push(trade(sec, "sell", date, qty));
      holdings.set(secId, q.minus(qty));
      return;
    }
    const sec = rng.pick(secs);
    const price = dec(market.price(sec, date));
    // Betrag 50 bis 5000 EUR (bei Trade Republic auch Sparplan-Größen mit Bruchstücken)
    const budget = dec(String(50 + Math.floor(rng.next() * 4950)));
    let qty = budget.div(price).toDecimalPlaces(qtyPlaces(sec), D.ROUND_DOWN);
    if (qty.lte(0)) qty = dec("1");
    events.push(trade(sec, "buy", date, qty));
    holdings.set(sec.id, (holdings.get(sec.id) ?? ZERO).plus(qty));
  }

  function dividend(sec: Security, date: string): DividendEvent | null {
    const held = holdings.get(sec.id) ?? ZERO;
    if (held.lte(0)) return null;
    const dps = dec(sec.dividendPerYear).div(sec.dividendFrequency).toDecimalPlaces(4);
    const grossLocal = r2(held.times(dps));
    if (grossLocal.lt(MIN_DIVIDEND)) return null;
    const withheldLocal = r2(grossLocal.times(sec.withholdingRate));
    const ecb = fxOf(sec.currency, date);
    const grossEur = ecb ? grossLocal.div(ecb) : grossLocal;
    let withheldEur = ecb ? withheldLocal.div(ecb) : withheldLocal;
    let brokerFxRate = "";
    let brokerGrossEur = s(grossLocal);
    let brokerWithheldEur = s(withheldLocal);
    if (o.broker === "tr" && ecb) {
      // Trade Republic rechnet selbst um (Spalte fx_rate, EUR je Einheit, leicht abweichend vom EZB-Kurs) und weist die
      // Steuer nur in EUR aus. Die App rechnet sie mit fx_rate zurück und dann zum EZB-Kurs (Annahme, README).
      const trRate = dec(1).div(ecb).times("0.997").toDecimalPlaces(6);
      brokerFxRate = s(trRate);
      brokerGrossEur = s(r2(grossLocal.times(trRate)));
      brokerWithheldEur = s(r2(withheldLocal.times(trRate)));
      withheldEur = dec(brokerWithheldEur).div(trRate).div(ecb);
    }
    const treaty = dividendTreatyRate(sec.country)?.rate ?? ZERO;
    return {
      kind: "dividend",
      id: id(),
      broker: o.broker,
      depot,
      date,
      datetime: `${date}T00:00:00`,
      securityId: sec.id,
      currency: sec.currency,
      quantityHeld: s(held),
      grossLocal: s(grossLocal),
      withheldLocal: s(withheldLocal),
      grossEur: s(grossEur),
      withheldEur: s(withheldEur),
      creditableEur: s(D.min(withheldEur, grossEur.times(treaty))),
      brokerFxRate,
      brokerGrossEur,
      brokerWithheldEur,
      fund: sec.assetClass === "FUND",
    };
  }

  const other = (type: string, date: string, amount: Dec, description: string, special: SpecialKind): OtherEvent => ({
    kind: "other",
    id: id(),
    broker: o.broker,
    depot,
    date,
    datetime: `${date}T${pad(rng.int(6, 8))}:${pad(rng.int(0, 59))}:00`,
    type,
    currency: "EUR",
    amountLocal: s(amount),
    description,
    special,
  });

  // Startguthaben
  events.push(other("deposit", days[0]!, dec("10000"), "Einzahlung", "cash"));
  let cash = dec("10000");

  for (const date of days) {
    const month = Number(date.slice(5, 7));
    const isFirstOfMonth = date === nextEcbDay(`${date.slice(0, 8)}01`);

    // Geldbewegungen und Zinsen am ersten EZB-Tag des Monats, vor dem Handel
    if (isFirstOfMonth) {
      const amount = r2(cash.times("0.02").div(12));
      if (amount.gt(0)) {
        // IBKR und SnapTrade: Broker-Zinsen (Einstellung, Standard KZ 863); Trade Republic, DEGIRO: Bankzinsen (KZ 861)
        const source = o.broker === "ibkr" || o.broker === "snaptrade" ? "broker" : "bank";
        events.push({ kind: "interest", id: id(), broker: o.broker, depot, date, datetime: `${date}T05:00:00`, currency: "EUR", amountLocal: s(amount), amountEur: s(amount), source });
      }
      const deposit = dec(String(100 * rng.int(1, 20)));
      events.push(other("deposit", date, deposit, "Einzahlung", "cash"));
      cash = cash.plus(deposit);
      if (o.broker === "tr") {
        const card = dec(`${rng.int(5, 200)}.${pad(rng.int(0, 99))}`);
        events.push(other("card", date, card.negated(), `Fiktivladen ${rng.int(1, 40)}`, "card"));
      }
    }

    // Handel: im Mittel tradesPerYear Ausführungen im Jahr
    let n = Math.floor(perDay);
    if (rng.chance(perDay - n)) n++;
    for (let i = 0; i < n; i++) maybeTrade(date);

    // Dividenden am 15. des Ausschüttungsmonats bzw. am nächsten EZB-Tag
    if (date === nextEcbDay(`${date.slice(0, 8)}15`)) {
      for (const sec of secs) {
        if (sec.dividendPerYear === "0") continue;
        const months = sec.dividendFrequency === 4 ? [2, 5, 8, 11] : sec.dividendFrequency === 2 ? [5, 11] : [5];
        if (!months.includes(month)) continue;
        const ev = dividend(sec, date);
        if (ev) events.push(ev);
      }
    }

    // IBKR: Stillhalter-Put auf eine Aktie in EUR, verfällt wertlos am dritten Freitag rund zwei Monate später
    if (o.broker === "ibkr" && isFirstOfMonth && rng.chance(0.5)) {
      const und = rng.pick(universe.filter((x) => x.assetClass === "STOCK" && x.currency === "EUR"));
      const expiry = thirdFriday(addDays(date, 60));
      const strike = dec(market.price(und, date)).times("0.9").toDecimalPlaces(0);
      const contract = `${und.symbol} ${expiry.slice(2, 4)}${expiry.slice(5, 7)}${expiry.slice(8, 10)}P${strike.toString().padStart(5, "0")}`;
      const premium = dec(String(0.5 + rng.next() * 2)).toDecimalPlaces(2);
      const option = { conid: String(++conid), underlying: und.symbol, putCall: "P" as const, strike: s(strike), expiry, multiplier: "100", openClose: "O" as const, expired: false };
      const open: TradeEvent = {
        kind: "trade",
        id: id(),
        broker: o.broker,
        depot,
        date,
        datetime: stamp(date, contract),
        securityId: contract,
        side: "sell",
        quantity: "1",
        price: s(premium),
        currency: "EUR",
        amountLocal: s(premium.times(100)),
        fee: "1",
        feeCurrency: "EUR",
        amountEur: s(premium.times(100)),
        feeEur: "1",
        brokerFxRate: "",
        orderId: rng.uuid(),
        option,
      };
      events.push(open);
      if (expiry <= o.end) {
        events.push({
          ...open,
          id: id(),
          date: expiry,
          datetime: `${expiry}T16:20:00`,
          side: "buy",
          price: "0",
          amountLocal: "0",
          fee: "0",
          amountEur: "0",
          feeEur: "0",
          orderId: "",
          option: { ...option, openClose: "C", expired: true },
        });
      }
    }
  }

  if (o.variant === "realistic") injectSpecials(rng, market, universe, o, events, holdings, id);
  return events.sort((a, b) => a.datetime.localeCompare(b.datetime) || a.id.localeCompare(b.id));
}

/** dritter Freitag des Monats von `iso` (Verfallstag von Optionen) */
export function thirdFriday(iso: string): string {
  let d = `${iso.slice(0, 8)}01`;
  let fridays = 0;
  for (;;) {
    if (new Date(msOf(d)).getUTCDay() === 5 && ++fridays === 3) return d;
    d = addDays(d, 1);
  }
}

/** Sonderfälle je Broker, wie sie in echten Exporten vorkommen */
const SPECIALS: Record<SynthBroker, SpecialKind[]> = {
  tr: ["saveback", "split", "maturity", "taxOptimization", "fundDistribution", "weekendDividend"],
  ibkr: ["cfd", "fx", "noTreatyDividend", "weekendDividend"],
  degiro: ["rename", "noTreatyDividend", "weekendDividend"],
  snaptrade: ["split", "noTreatyDividend", "weekendDividend"],
};

/** erfundenes Wertpapier aus dem Vereinigten Königreich (DBA-Satz in der App nicht hinterlegt) */
export const NO_TREATY_ISIN = makeIsin("GB", "9F0000000");
/** erfundene Anleihe für die Fälligkeit bei Trade Republic */
export const BOND_ISIN = makeIsin("DE", "000F00001");

/** Sonderfälle aus echten Exporten; die App muss jeden davon melden (nicht still rechnen). */
function injectSpecials(rng: Rng, market: Market, universe: Security[], o: SimOptions, events: SynthEvent[], holdings: Map<string, Dec>, id: () => string) {
  const depot = DEPOT[o.broker];
  const years = Number(o.end.slice(0, 4)) - Number(o.start.slice(0, 4)) + 1;
  const count = Math.max(SPECIALS[o.broker].length, Math.round(o.tradesPerYear * years * 0.02));
  const held = [...holdings.keys()].filter((k) => universe.some((u) => u.id === k));
  const span = Math.round((msOf(o.end) - msOf(o.start)) / 86_400_000);
  const usd = universe.filter((x) => x.assetClass === "STOCK" && x.currency === "USD");
  const kinds = SPECIALS[o.broker];
  // Broker fassen Dividende und Steuer desselben Wertpapiers am selben Zahltag zusammen: je Wertpapier und Tag nur ein
  // Sonderfall, sonst würde aus zwei Fällen ein Hinweis
  const used = new Set<string>();
  const isSaturday = (d: string) => new Date(msOf(d)).getUTCDay() === 6;
  for (let i = 0; i < count; i++) {
    const kind = kinds[i % kinds.length]!;
    let date = nextEcbDay(addDays(o.start, rng.int(30, Math.max(31, span - 10))));
    if (kind === "weekendDividend") while (!isSaturday(date)) date = addDays(date, 1);
    while (used.has(`${kind}|${date}`)) date = kind === "weekendDividend" ? addDays(date, 7) : nextEcbDay(addDays(date, 1));
    used.add(`${kind}|${date}`);
    if (date > o.end) continue;
    const base = { id: id(), broker: o.broker, depot, date, special: kind } as const;
    const divBase = { ...base, kind: "dividend" as const, datetime: `${date}T00:00:00`, quantityHeld: "10", fund: false };
    if (kind === "noTreatyDividend") {
      events.push({ ...divBase, securityId: NO_TREATY_ISIN, currency: "EUR", grossLocal: "12.00", withheldLocal: "3.00", grossEur: "12", withheldEur: "3", creditableEur: "0", brokerFxRate: "", brokerGrossEur: "12.00", brokerWithheldEur: "3.00" });
      continue;
    }
    if (kind === "weekendDividend" && usd.length > 0) {
      // Zahltag an einem Samstag in USD: ohne EZB-Kurs an diesem Tag rechnet die App nicht
      events.push({ ...divBase, securityId: rng.pick(usd).id, currency: "USD", grossLocal: "10.00", withheldLocal: "1.50", grossEur: "0", withheldEur: "0", creditableEur: "0", brokerFxRate: "0.920000", brokerGrossEur: "9.20", brokerWithheldEur: "1.38" });
      continue;
    }
    if (kind === "fundDistribution") {
      const etf = universe.find((x) => x.assetClass === "FUND")!;
      events.push({ ...divBase, securityId: etf.id, currency: "EUR", quantityHeld: "5", grossLocal: "4.20", withheldLocal: "0", grossEur: "4.2", withheldEur: "0", creditableEur: "0", brokerFxRate: "", brokerGrossEur: "4.20", brokerWithheldEur: "0", fund: true });
      continue;
    }
    const secId = kind === "maturity" ? BOND_ISIN : held.length ? rng.pick(held) : universe[0]!.id;
    const sec = universe.find((x) => x.id === secId) ?? universe[0]!;
    const amount =
      kind === "saveback" ? `${rng.int(0, 15)}.${String(rng.int(1, 99)).padStart(2, "0")}` : kind === "maturity" ? "20.21" : kind === "taxOptimization" ? "4.21" : kind === "cfd" ? market.price(sec, date) : "0";
    events.push({ kind: "other", ...base, datetime: `${date}T08:00:00`, type: kind, securityId: secId, currency: kind === "fx" ? "USD" : "EUR", amountLocal: amount, quantity: kind === "split" || kind === "rename" ? "15" : "1", description: `Sonderfall ${kind}` });
  }
}
