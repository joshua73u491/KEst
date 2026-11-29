import { dec, ZERO, type Dec } from "../../decimal.js";
import type { DividendEvent, Security, SynthEvent, TradeEvent } from "../model.js";
import { addDays, isEcbDay } from "../random.js";
import { compact, hashHex, type RenderContext, type RenderedFile } from "./util.js";

/**
 * IBKR Activity Flex Query (XML), eine Datei je Kalenderjahr (IBKR liefert höchstens 365 Tage je Abruf). Attribute und
 * Reihenfolge wie in den anonymisierten echten Flex-Dateien im IBKR-Importer von Portfolio Performance (Stand 14.11.2026):
 * dateTime „JJJJMMTT;hhmmss“ ohne tradeTime, Kommission negativ, proceeds negativ bei Käufen, Verfall einer Option als
 * BookTrade zum Preis 0 mit notes „Ep“, Dividende und Quellensteuer als getrennte CashTransactions mit Zahltag 20:20 Uhr,
 * OpenPositions zum Ende des Zeitraums, ConversionRates je Handelstag.
 */

export const IBKR_ACCOUNT = "U9000001";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const el = (name: string, attrs: Array<[string, string]>) => `<${name} ${attrs.map(([k, v]) => `${k}="${esc(v)}"`).join(" ")} />`;

const EXCHANGE: Record<string, [listing: string, exchange: string]> = {
  US: ["NASDAQ", "IBKRATS"],
  DE: ["IBIS", "IBIS"],
  FR: ["SBF", "SBF"],
  NL: ["AEB", "AEB"],
  CH: ["EBS", "EBS"],
  IE: ["IBIS2", "IBIS2"],
  LU: ["IBIS2", "IBIS2"],
  GB: ["LSE", "LSE"],
};

const conidOf = (sec: Security) => String(10_000_000 + (parseInt(hashHex(sec.id, 7), 16) % 89_999_999));
const stamp = (datetime: string) => `${compact(datetime.slice(0, 10))};${datetime.slice(11, 19).replace(/:/g, "")}`;
const settle = (date: string) => {
  let d = date;
  for (let n = 0; n < 2; ) {
    d = addDays(d, 1);
    if (isEcbDay(d)) n++;
  }
  return compact(d);
};
const neg = (v: Dec) => (v.isZero() ? "0" : v.negated().toString());

interface Options {
  /** zusätzlich Zeilen mit Detailstufe ORDER (Zusammenfassung je Auftrag), wie bei manchen Flex Queries */
  orderRows?: boolean;
}

export function renderIbkr(events: SynthEvent[], ctx: RenderContext, period: { start: string; end: string }, options: Options = {}): RenderedFile[] {
  const files: RenderedFile[] = [];
  const held = new Map<string, Dec>();
  const optionsHeld = new Map<string, { t: TradeEvent; qty: Dec }>();
  let pending = [...events];

  for (let year = Number(period.start.slice(0, 4)); year <= Number(period.end.slice(0, 4)); year++) {
    const from = year === Number(period.start.slice(0, 4)) ? period.start : `${year}-01-01`;
    const to = year === Number(period.end.slice(0, 4)) ? period.end : `${year}-12-31`;
    const inYear = pending.filter((e) => e.date <= to);
    pending = pending.filter((e) => e.date > to);
    const trades: string[] = [];
    const cash: string[] = [];

    for (const e of inYear) {
      if (e.kind === "trade") {
        trades.push(...tradeRows(e, ctx, options));
        if (e.option) {
          const cur = optionsHeld.get(e.option.conid)?.qty ?? ZERO;
          const q = cur.plus(e.side === "buy" ? e.quantity : dec(e.quantity).negated());
          if (q.isZero()) optionsHeld.delete(e.option.conid);
          else optionsHeld.set(e.option.conid, { t: e, qty: q });
        } else {
          const q = (held.get(e.securityId) ?? ZERO).plus(e.side === "buy" ? e.quantity : dec(e.quantity).negated());
          held.set(e.securityId, q);
        }
      } else if (e.kind === "dividend") cash.push(...dividendRows(e, ctx));
      else if (e.kind === "interest") {
        const month = new Date(`${e.date}T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" }).toUpperCase();
        cash.push(cashRow(e.id, "EUR", "", null, `EUR CREDIT INT FOR ${month}-${e.date.slice(0, 4)}`, compact(e.date), e.amountEur, "Broker Interest Received"));
      } else if (e.special === "cash") {
        cash.push(cashRow(e.id, "EUR", "", null, "CASH RECEIPTS / ELECTRONIC FUND TRANSFERS", compact(e.date), e.amountLocal, "Deposits/Withdrawals"));
      } else if (e.special === "cfd" || e.special === "fx") {
        trades.push(specialTrade(e.special, e.id, e.datetime, e.securityId ?? "", e.amountLocal, ctx));
      } else throw new Error(`IBKR: Ereignis ${e.special ?? e.type} wird nicht dargestellt`);
    }

    // Bestand zum Ende des Zeitraums laut Broker (Abgleich in der App)
    const markDay = (() => {
      let d = to;
      while (!isEcbDay(d)) d = addDays(d, -1);
      return d;
    })();
    const positions: string[] = [];
    for (const [id, q] of [...held.entries()].sort()) {
      if (q.isZero()) continue;
      const sec = ctx.securities.get(id)!;
      const mark = dec(ctx.market.price(sec, markDay));
      positions.push(
        el("OpenPosition", [
          ["accountId", IBKR_ACCOUNT], ["acctAlias", ""], ["model", ""], ["currency", sec.currency], ["fxRateToBase", fxToBase(ctx, sec.currency, markDay)],
          ["assetCategory", "STK"], ["subCategory", sec.assetClass === "FUND" ? "ETF" : "COMMON"], ["symbol", sec.symbol], ["description", sec.name.toUpperCase()],
          ["conid", conidOf(sec)], ["securityID", sec.id], ["securityIDType", "ISIN"], ["cusip", ""], ["isin", sec.id], ["listingExchange", (EXCHANGE[sec.country] ?? ["IBIS", ""])[0]],
          ["underlyingConid", ""], ["underlyingSymbol", ""], ["multiplier", "1"], ["strike", ""], ["expiry", ""], ["putCall", ""], ["principalAdjustFactor", ""],
          ["reportDate", compact(to)], ["position", q.toString()], ["markPrice", mark.toString()], ["positionValue", mark.times(q).toDecimalPlaces(2).toString()],
          ["openPrice", ""], ["costBasisPrice", ""], ["costBasisMoney", ""], ["percentOfNAV", ""], ["fifoPnlUnrealized", ""], ["side", "Long"],
          ["levelOfDetail", "SUMMARY"], ["openDateTime", ""], ["holdingPeriodDateTime", ""], ["code", ""],
        ]),
      );
    }
    for (const { t, qty } of optionsHeld.values()) {
      const o = t.option!;
      positions.push(
        el("OpenPosition", [
          ["accountId", IBKR_ACCOUNT], ["currency", "EUR"], ["assetCategory", "OPT"], ["subCategory", "P"], ["symbol", t.securityId], ["description", t.securityId],
          ["conid", o.conid], ["isin", ""], ["underlyingSymbol", o.underlying], ["multiplier", o.multiplier], ["strike", o.strike], ["expiry", compact(o.expiry)], ["putCall", o.putCall],
          ["reportDate", compact(to)], ["position", qty.toString()], ["side", qty.lt(0) ? "Short" : "Long"], ["levelOfDetail", "SUMMARY"],
        ]),
      );
    }

    const rates: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (!isEcbDay(d)) continue;
      for (const ccy of ["USD", "CHF", "GBP"]) rates.push(el("ConversionRate", [["reportDate", compact(d)], ["fromCurrency", ccy], ["toCurrency", "EUR"], ["rate", fxToBase(ctx, ccy, d)]]));
    }

    const lines = [
      '<FlexQueryResponse queryName="KESt-Ruecklage" type="AF">',
      '<FlexStatements count="1">',
      `<FlexStatement accountId="${IBKR_ACCOUNT}" fromDate="${compact(from)}" toDate="${compact(to)}" period="" whenGenerated="${compact(addDays(to, 1))};060000">`,
      el("AccountInformation", [["accountId", IBKR_ACCOUNT], ["acctAlias", ""], ["currency", "EUR"], ["name", "Fiktiv Testperson"], ["accountType", "Individual"], ["customerType", "Individual"], ["dateOpened", compact(period.start)]]),
      "<Trades>",
      ...trades,
      "</Trades>",
      "<CashTransactions>",
      ...cash,
      "</CashTransactions>",
      "<OpenPositions>",
      ...positions,
      "</OpenPositions>",
      "<ConversionRates>",
      ...rates,
      "</ConversionRates>",
      "</FlexStatement>",
      "</FlexStatements>",
      "</FlexQueryResponse>",
    ];
    files.push({ name: `ibkr/flex-${year}.xml`, text: lines.join("\n") + "\n", rows: trades.length + cash.length + positions.length });
  }
  return files;
}

/** Kurs Fremdwährung → EUR, wie IBKR ihn als fxRateToBase meldet (Kehrwert des EZB-Kurses, 5 Stellen) */
function fxToBase(ctx: RenderContext, ccy: string, date: string): string {
  if (ccy === "EUR") return "1";
  let d = date;
  while (!isEcbDay(d)) d = addDays(d, -1);
  return dec(1).div(ctx.market.ecb(ccy, d)).toDecimalPlaces(5).toString();
}

function tradeRows(t: TradeEvent, ctx: RenderContext, options: Options): string[] {
  const o = t.option;
  const sec = o ? undefined : ctx.securities.get(t.securityId);
  if (!o && !sec) throw new Error(`Wertpapier ${t.securityId} fehlt`);
  const buy = t.side === "buy";
  const qty = dec(t.quantity);
  const money = dec(t.amountLocal);
  const fee = dec(t.fee);
  const proceeds = buy ? neg(money) : money.toString();
  const netCash = buy ? money.plus(fee).negated() : money.minus(fee);
  const [listing, exchange] = sec ? (EXCHANGE[sec.country] ?? ["IBIS", "IBIS"]) : ["EUREX", "EUREX"];
  const txId = String(30_000_000_000 + (parseInt(hashHex(`ib|${t.id}`, 8), 16) % 9_000_000_000));
  const expired = o?.expired === true;
  const attrs: Array<[string, string]> = [
    ["accountId", IBKR_ACCOUNT], ["acctAlias", ""], ["model", ""], ["currency", t.currency], ["fxRateToBase", fxToBase(ctx, t.currency, t.date)],
    ["assetCategory", o ? "OPT" : "STK"], ["subCategory", o ? o.putCall : sec!.assetClass === "FUND" ? "ETF" : "COMMON"],
    ["symbol", o ? t.securityId : sec!.symbol], ["description", o ? `${o.underlying} ${o.expiry} ${o.strike} ${o.putCall}` : sec!.name.toUpperCase()],
    ["conid", o ? o.conid : conidOf(sec!)], ["securityID", o ? "" : sec!.id], ["securityIDType", o ? "" : "ISIN"], ["cusip", ""], ["isin", o ? "" : sec!.id],
    ["listingExchange", listing], ["underlyingConid", ""], ["underlyingSymbol", o ? o.underlying : ""], ["underlyingSecurityID", ""], ["underlyingListingExchange", ""], ["issuer", ""],
    ["multiplier", o ? o.multiplier : "1"], ["strike", o ? o.strike : ""], ["expiry", o ? compact(o.expiry) : ""], ["tradeID", txId.slice(0, 10)], ["putCall", o ? o.putCall : ""],
    ["relatedTradeID", ""], ["principalAdjustFactor", ""], ["reportDate", compact(t.date)], ["dateTime", stamp(t.datetime)], ["tradeDate", compact(t.date)],
    ["settleDateTarget", expired ? compact(t.date) : settle(t.date)], ["transactionType", expired ? "BookTrade" : "ExchTrade"], ["exchange", expired ? "--" : exchange],
    ["quantity", buy ? qty.toString() : qty.negated().toString()], ["tradePrice", t.price], ["tradeMoney", buy ? money.toString() : money.negated().toString()],
    ["proceeds", proceeds], ["taxes", "0"], ["ibCommission", neg(fee)], ["ibCommissionCurrency", t.feeCurrency], ["netCash", netCash.toString()],
    ["closePrice", t.price], ["openCloseIndicator", o ? o.openClose : buy ? "O" : "C"], ["notes", expired ? "Ep" : ""], ["cost", buy ? money.plus(fee).toString() : ""],
    ["fifoPnlRealized", "0"], ["fxPnl", "0"], ["mtmPnl", "0"], ["origTradePrice", "0"], ["origTradeDate", ""], ["origTradeID", ""], ["origOrderID", "0"], ["clearingFirmID", ""],
    ["buySell", buy ? "BUY" : "SELL"], ["transactionID", txId], ["ibOrderID", String(Number(txId) - 20_000_000_000)], ["relatedTransactionID", ""],
    ["ibExecID", expired ? "" : `0000${hashHex(t.id, 4)}.${hashHex(`x${t.id}`, 8)}.01.01`], ["brokerageOrderID", ""], ["orderReference", ""], ["volatilityOrderLink", ""],
    ["exchOrderId", "N/A"], ["extExecID", ""], ["orderTime", expired ? "" : stamp(t.datetime)], ["openDateTime", ""], ["holdingPeriodDateTime", ""], ["whenRealized", ""],
    ["whenReopened", ""], ["levelOfDetail", "EXECUTION"], ["changeInPrice", "0"], ["changeInQuantity", "0"], ["orderType", expired ? "" : "LMT"], ["traderID", ""],
    ["isAPIOrder", "N"], ["accruedInt", "0"],
  ];
  const rows = [el("Trade", attrs)];
  if (options.orderRows && !expired) {
    rows.push(el("Order", attrs.map(([k, v]): [string, string] => (k === "levelOfDetail" ? [k, "ORDER"] : k === "transactionID" || k === "ibExecID" ? [k, ""] : [k, v]))));
  }
  return rows;
}

function cashRow(id: string, currency: string, isin: string, sec: Security | null, description: string, dateTime: string, amount: string, type: string): string {
  const txId = String(20_000_000_000 + (parseInt(hashHex(`ibc|${id}|${type}`, 8), 16) % 9_000_000_000));
  return el("CashTransaction", [
    ["accountId", IBKR_ACCOUNT], ["acctAlias", ""], ["model", ""], ["currency", currency], ["fxRateToBase", ""], ["assetCategory", sec ? "STK" : ""],
    ["subCategory", sec ? (sec.assetClass === "FUND" ? "ETF" : "COMMON") : ""], ["symbol", sec?.symbol ?? ""], ["description", description],
    ["conid", sec ? conidOf(sec) : ""], ["securityID", isin], ["securityIDType", isin ? "ISIN" : ""], ["cusip", ""], ["isin", isin], ["listingExchange", ""],
    ["underlyingConid", ""], ["underlyingSymbol", ""], ["underlyingSecurityID", ""], ["underlyingListingExchange", ""], ["issuer", ""], ["multiplier", sec ? "1" : "0"],
    ["strike", ""], ["expiry", ""], ["putCall", ""], ["principalAdjustFactor", ""], ["dateTime", dateTime], ["settleDate", dateTime.slice(0, 8)], ["amount", amount],
    ["type", type], ["tradeID", ""], ["code", ""], ["transactionID", txId], ["reportDate", dateTime.slice(0, 8)], ["clientReference", ""], ["actionID", ""], ["levelOfDetail", "DETAIL"],
  ]);
}

function dividendRows(d: DividendEvent, ctx: RenderContext): string[] {
  const sec = ctx.securities.get(d.securityId) ?? null;
  const symbol = sec?.symbol ?? "FKGB";
  const perShare = dec(d.grossLocal).div(d.quantityHeld).toDecimalPlaces(4).toString();
  const desc = `${symbol}(${d.securityId}) CASH DIVIDEND ${d.currency} ${perShare} PER SHARE (Ordinary Dividend)`;
  const when = `${compact(d.date)};202000`;
  const rows = [cashRow(d.id, d.currency, d.securityId, sec, desc, when, d.grossLocal, "Dividends")];
  if (!dec(d.withheldLocal).isZero()) {
    rows.push(cashRow(d.id, d.currency, d.securityId, sec, `${desc} - ${d.securityId.slice(0, 2)} TAX`, when, dec(d.withheldLocal).negated().toString(), "Withholding Tax"));
  }
  return rows;
}

/** CFD und Devisentausch (realistische Variante): die App meldet beides als nicht berechnet */
function specialTrade(kind: "cfd" | "fx", id: string, datetime: string, securityId: string, amount: string, ctx: RenderContext): string {
  const sec = ctx.securities.get(securityId);
  const date = datetime.slice(0, 10);
  const attrs: Array<[string, string]> =
    kind === "cfd"
      ? [["currency", sec?.currency ?? "EUR"], ["assetCategory", "CFD"], ["symbol", sec?.symbol ?? "FKCFD"], ["description", `${sec?.name.toUpperCase() ?? "FIKTIV"} CFD`], ["isin", ""], ["quantity", "10"], ["tradePrice", amount], ["proceeds", dec(amount).times(-10).toString()]]
      : [["currency", "USD"], ["assetCategory", "CASH"], ["symbol", "EUR.USD"], ["description", "EUR.USD"], ["isin", ""], ["quantity", "1000"], ["tradePrice", "1.08"], ["proceeds", "-1080"]];
  return el("Trade", [
    ["accountId", IBKR_ACCOUNT], ...attrs, ["tradeDate", compact(date)], ["dateTime", stamp(datetime)], ["ibCommission", "-2"], ["ibCommissionCurrency", "USD"],
    ["buySell", "BUY"], ["transactionType", "ExchTrade"], ["transactionID", String(40_000_000_000 + (parseInt(hashHex(`ibs|${id}`, 8), 16) % 9_000_000_000))], ["levelOfDetail", "EXECUTION"],
  ]);
}
