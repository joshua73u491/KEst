import { dec, D, ZERO, type Dec } from "../decimal.js";
import type { Expected, ExpectedYear, Security, SynthEvent, TradeEvent } from "./model.js";

/**
 * Soll-Ergebnis eines Datensatzes, gerechnet direkt aus den Ereignissen (`events.jsonl`), ohne die Importer der App.
 * Regeln (Quellen in `src/costBasis.ts`, `src/basket275.ts`, `src/derivatives.ts`, `src/yearReport.ts`):
 * - gleitender Durchschnittspreis je Depot und Wertpapier (§ 27a Abs. 4 Z 3 EStG), Spesen nicht in den Anschaffungskosten
 * - Verkaufsergebnis je Verkauf, Überschüsse und Verluste getrennt je Topf (KZ 994/892, 995/896, 174/176)
 * - Stillhalterprämie bei Verfall zum Tarif (KZ 857), Spesen mindern das Ergebnis (Einstellung „Tarif“)
 * - anrechenbare Quellensteuer je Dividende höchstens DBA-Satz, nach dem Verlustausgleich höchstens 27,5 % der
 *   verbleibenden Dividenden (Annahme im README)
 * - Broker-Zinsen in KZ 863 (Standardeinstellung), Bankzinsen in KZ 861
 * Einstellungen: nicht steuereinfach, Derivate zum Tarif, Broker-Zinsen KZ 863.
 *
 * Ereignisse mit Sonderfall (Variante „realistic“) sind nicht enthalten; das Ergebnis ist dann nur ein Richtwert.
 */

const RATE = dec("0.275");
const BANK_RATE = dec("0.25");

type Pot = "security" | "securitizedDerivative" | "crypto" | "derivative";

interface YearAcc {
  gains: Record<Pot, Dec[]>;
  dividendsGross: Dec;
  creditable: Dec;
  brokerInterest: Dec;
  bankInterest: Dec;
  fees: Dec;
  sales: number;
  dividends: number;
  interest: number;
}

const newYear = (): YearAcc => ({
  gains: { security: [], securitizedDerivative: [], crypto: [], derivative: [] },
  dividendsGross: ZERO,
  creditable: ZERO,
  brokerInterest: ZERO,
  bankInterest: ZERO,
  fees: ZERO,
  sales: 0,
  dividends: 0,
  interest: 0,
});

const sum = (xs: Dec[]) => xs.reduce((a, b) => a.plus(b), ZERO);
const gainsOnly = (xs: Dec[]) => sum(xs.filter((x) => x.gt(0)));
const lossesOnly = (xs: Dec[]) => sum(xs.filter((x) => x.lt(0))).abs();

/** Steuertopf eines Wertpapiers laut Anlageklasse */
function potOf(t: TradeEvent, byId: Map<string, Security>): Pot {
  if (t.option) return "derivative";
  const cls = byId.get(t.securityId)?.assetClass;
  if (cls === "CRYPTO") return "crypto";
  if (cls === "DERIVATIVE") return "securitizedDerivative";
  if (cls === "STOCK" || cls === "FUND") return "security";
  throw new Error(`Wertpapier ${t.securityId} fehlt im Universum`);
}

export function expectedOf(events: SynthEvent[], universe: Security[], period: { start: string; end: string }, exact: boolean): Expected {
  const byId = new Map(universe.map((u) => [u.id, u]));
  const years = new Map<string, YearAcc>();
  for (let y = Number(period.start.slice(0, 4)); y <= Number(period.end.slice(0, 4)); y++) years.set(String(y), newYear());
  const yearOf = (date: string) => {
    const acc = years.get(date.slice(0, 4));
    if (!acc) throw new Error(`Ereignis am ${date} liegt außerhalb des Zeitraums`);
    return acc;
  };

  const book = new Map<string, { qty: Dec; cost: Dec }>();
  const deriv = new Map<string, { depot: string; contract: string; qty: Dec; gross: Dec; fees: Dec }>();
  let specials = 0;

  // Reihenfolge wie in der Auswertung: Zeitpunkt, bei gleichem Zeitpunkt zuerst Käufe
  const ordered = [...events].sort((a, b) => a.datetime.localeCompare(b.datetime) || rank(a) - rank(b));
  for (const e of ordered) {
    if (e.special && e.special !== "cash" && e.special !== "card") {
      specials++;
      continue;
    }
    if (e.kind === "other") continue;
    const acc = yearOf(e.date);
    if (e.kind === "interest") {
      if (e.source === "broker") acc.brokerInterest = acc.brokerInterest.plus(e.amountEur);
      else acc.bankInterest = acc.bankInterest.plus(e.amountEur);
      acc.interest++;
      continue;
    }
    if (e.kind === "dividend") {
      if (e.fund) throw new Error(`Fondsausschüttung ${e.id} ist kein exakt prüfbares Ereignis`);
      acc.dividendsGross = acc.dividendsGross.plus(e.grossEur);
      acc.creditable = acc.creditable.plus(e.creditableEur);
      acc.dividends++;
      continue;
    }
    // Trade
    acc.fees = acc.fees.plus(e.feeEur);
    const q = dec(e.quantity);
    const amount = dec(e.amountEur);
    if (e.option) {
      const key = `${e.depot}|${e.option.conid}`;
      const s = deriv.get(key) ?? { depot: e.depot, contract: e.option.conid, qty: ZERO, gross: ZERO, fees: ZERO };
      deriv.set(key, s);
      const sign = e.side === "buy" ? 1 : -1;
      const fee = dec(e.feeEur);
      const closing = (s.qty.gt(0) && sign < 0) || (s.qty.lt(0) && sign > 0);
      let rest = q;
      if (closing) {
        const closeQ = D.min(q, s.qty.abs());
        const share = closeQ.div(s.qty.abs());
        const grossPart = s.gross.times(share);
        const feePart = s.fees.times(share);
        const amountPart = amount.times(closeQ).div(q);
        const feeNow = fee.times(closeQ).div(q);
        const gain = s.qty.gt(0) ? amountPart.minus(feeNow).minus(grossPart.plus(feePart)) : grossPart.minus(feePart).minus(amountPart.plus(feeNow));
        acc.gains.derivative.push(gain);
        acc.sales++;
        s.gross = s.gross.minus(grossPart);
        s.fees = s.fees.minus(feePart);
        s.qty = s.qty.plus(closeQ.times(sign));
        rest = q.minus(closeQ);
      }
      if (rest.gt(0)) {
        s.gross = s.gross.plus(amount.times(rest).div(q));
        s.fees = s.fees.plus(fee.times(rest).div(q));
        s.qty = s.qty.plus(rest.times(sign));
      }
      continue;
    }
    const key = `${e.depot}|${e.securityId}`;
    const pos = book.get(key) ?? { qty: ZERO, cost: ZERO };
    if (e.side === "buy") {
      book.set(key, { qty: pos.qty.plus(q), cost: pos.cost.plus(amount) });
      continue;
    }
    if (q.gt(pos.qty)) throw new Error(`Verkauf ${e.id} übersteigt den Bestand`);
    const costSold = q.eq(pos.qty) ? pos.cost : pos.cost.div(pos.qty).times(q);
    const rest = pos.qty.minus(q);
    book.set(key, { qty: rest, cost: rest.isZero() ? ZERO : pos.cost.minus(costSold) });
    acc.gains[potOf(e, byId)].push(amount.minus(costSold));
    acc.sales++;
  }

  const out: Record<string, ExpectedYear> = {};
  for (const [year, a] of years) {
    const kz994 = gainsOnly(a.gains.security);
    const kz892 = lossesOnly(a.gains.security);
    const kz995 = gainsOnly(a.gains.securitizedDerivative);
    const kz896 = lossesOnly(a.gains.securitizedDerivative);
    const kz174 = gainsOnly(a.gains.crypto);
    const kz176 = lossesOnly(a.gains.crypto);
    const kz863 = a.dividendsGross.plus(a.brokerInterest);
    const netGains = kz994.plus(kz995).plus(kz174).minus(kz892).minus(kz896).minus(kz176);
    const total = netGains.plus(kz863);
    const base = D.max(ZERO, total);
    const remaining = netGains.lt(0) ? D.max(ZERO, kz863.plus(netGains)) : kz863;
    const kz998 = D.min(a.creditable, remaining.times(RATE));
    out[year] = {
      kz994: kz994.toString(),
      kz892: kz892.toString(),
      kz995: kz995.toString(),
      kz896: kz896.toString(),
      kz174: kz174.toString(),
      kz176: kz176.toString(),
      kz863: kz863.toString(),
      kz998: kz998.toString(),
      kz861: a.bankInterest.toString(),
      kz857: sum(a.gains.derivative).toString(),
      brokerInterestEur: a.brokerInterest.toString(),
      dividendsGrossEur: a.dividendsGross.toString(),
      dividendsCreditableEur: a.creditable.toString(),
      taxableBaseEur: base.toString(),
      tax275Eur: D.max(ZERO, base.times(RATE).minus(kz998)).toString(),
      tax25Eur: D.max(ZERO, a.bankInterest).times(BANK_RATE).toString(),
      feesEur: a.fees.toString(),
      sales: a.sales,
      dividends: a.dividends,
      interest: a.interest,
    };
  }

  const positions = [...book.entries()]
    .filter(([, p]) => !p.qty.isZero())
    .map(([key, p]) => {
      const [depot = "", isin = ""] = key.split("|");
      return { depot, isin, quantity: p.qty.toString(), costEur: p.cost.toString() };
    })
    .sort((a, b) => a.depot.localeCompare(b.depot) || a.isin.localeCompare(b.isin));
  const openDerivatives = [...deriv.values()]
    .filter((s) => !s.qty.isZero())
    .map((s) => ({ depot: s.depot, contract: s.contract, quantity: s.qty.toString(), basisEur: (s.qty.gt(0) ? s.gross.plus(s.fees) : s.gross.minus(s.fees)).toString() }))
    .sort((a, b) => a.depot.localeCompare(b.depot) || a.contract.localeCompare(b.contract));

  return {
    format: "kest-synth-expected",
    version: 1,
    exact,
    settings: { brokerInterestKz: "863", derivativesTreatment: "tariff", taxSimpleSince: "" },
    years: out,
    positions,
    openDerivatives,
    specials,
  };
}

const rank = (e: SynthEvent) => (e.kind === "trade" && e.side === "sell" ? 1 : 0);
