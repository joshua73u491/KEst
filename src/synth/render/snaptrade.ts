import { dec } from "../../decimal.js";
import type { Security, SynthEvent } from "../model.js";
import { DEPOT } from "../simulate.js";
import { hashHex, uuidOf, type RenderContext, type RenderedFile } from "./util.js";

/**
 * SnapTrade-Abruf, wie ihn `src/sync/snaptrade.ts` speichert (`source: "snaptrade"`, Konten und Aktivitäten je Konto).
 * Felder einer Aktivität laut OpenAPI von SnapTrade (UniversalActivity): id, type, symbol, option_symbol, units, price,
 * amount, fee, currency, fx_rate, trade_date, settlement_date, institution, description. SnapTrade liefert keine ISIN;
 * sie steht hier wie bei vielen Brokern in der Beschreibung.
 */

const ACCOUNT_ID = "9f1e2d3c-4b5a-4968-8776-655443322110";

export function renderSnapTrade(events: SynthEvent[], ctx: RenderContext, fetchedAt: string): RenderedFile {
  const [, displayName, masked] = /^SnapTrade (.+) (\*{4}\d{4})$/.exec(DEPOT.snaptrade)!;
  const symbolOf = (id: string) => {
    const sec: Security | undefined = ctx.securities.get(id);
    const figi = `BBG${hashHex(`figi|${id}`, 9).toUpperCase()}`;
    return {
      id: uuidOf(`sym|${id}`),
      symbol: sec?.symbol ?? `FK${id.slice(0, 2)}`,
      raw_symbol: sec?.symbol ?? `FK${id.slice(0, 2)}`,
      description: sec?.name ?? "Fiktiv Great Britain plc",
      currency: { id: uuidOf(`ccy|${sec?.currency ?? "EUR"}`), code: sec?.currency ?? "EUR", name: sec?.currency ?? "EUR" },
      exchange: { code: sec?.country === "US" ? "NASDAQ" : "XETRA", mic_code: sec?.country === "US" ? "XNAS" : "XETR", name: sec?.country === "US" ? "Nasdaq" : "Xetra" },
      type: sec?.assetClass === "FUND" ? { code: "et", description: "ETF" } : { code: "cs", description: "Common Stock" },
      figi_code: figi,
      figi_instrument: { figi_code: figi, figi_share_class: `BBG${hashHex(`share|${id}`, 9).toUpperCase()}` },
    };
  };
  const n = (v: string) => Number(dec(v).toString());
  const activities: Array<Record<string, unknown>> = [];
  const base = (e: SynthEvent, suffix = "") => ({
    id: uuidOf(`snap|${e.id}${suffix}`),
    trade_date: `${e.datetime}.000Z`,
    settlement_date: `${e.date}T00:00:00.000Z`,
    option_symbol: null,
    option_type: "",
    fx_rate: null,
    institution: "Fiktiv Broker",
    external_reference_id: e.id,
  });

  for (const e of events) {
    if (e.kind === "trade") {
      const sec = ctx.securities.get(e.securityId)!;
      const buy = e.side === "buy";
      activities.push({
        ...base(e),
        type: buy ? "BUY" : "SELL",
        symbol: symbolOf(e.securityId),
        units: buy ? n(e.quantity) : -n(e.quantity),
        price: n(e.price),
        amount: buy ? -n(e.amountLocal) : n(e.amountLocal),
        fee: n(e.fee),
        currency: { code: e.currency },
        description: `${buy ? "Kauf" : "Verkauf"} ${sec.name} ${sec.id}`,
      });
      continue;
    }
    if (e.kind === "dividend") {
      activities.push({ ...base(e), type: "DIVIDEND", symbol: symbolOf(e.securityId), units: 0, price: 0, amount: n(e.grossLocal), fee: 0, currency: { code: e.currency }, description: `Dividende ${e.securityId}` });
      if (!dec(e.withheldLocal).isZero()) {
        activities.push({ ...base(e, "|tax"), type: "TAX", symbol: symbolOf(e.securityId), units: 0, price: 0, amount: -n(e.withheldLocal), fee: 0, currency: { code: e.currency }, description: `Quellensteuer ${e.securityId}` });
      }
      continue;
    }
    if (e.kind === "interest") {
      activities.push({ ...base(e), type: "INTEREST", symbol: null, units: 0, price: 0, amount: n(e.amountEur), fee: 0, currency: { code: "EUR" }, description: "Zinsen" });
      continue;
    }
    if (e.special === "cash") {
      activities.push({ ...base(e), type: "CONTRIBUTION", symbol: null, units: 0, price: 0, amount: n(e.amountLocal), fee: 0, currency: { code: "EUR" }, description: "Einzahlung" });
      continue;
    }
    if (e.special === "split") {
      activities.push({ ...base(e), type: "SPLIT", symbol: symbolOf(e.securityId ?? ""), units: n(e.quantity ?? "1"), price: 0, amount: 0, fee: 0, currency: { code: "EUR" }, description: `Aktiensplit ${e.securityId ?? ""}` });
      continue;
    }
    throw new Error(`SnapTrade: Ereignis ${e.special ?? e.type} wird nicht dargestellt`);
  }

  const snapshot = {
    source: "snaptrade",
    version: 1,
    fetchedAt,
    accounts: [{ id: ACCOUNT_ID, kind: "investment", display_name: displayName, masked_account_number: masked, institution_name: "Fiktiv Broker", number: "FKT4711" }],
    activities: { [ACCOUNT_ID]: activities },
  };
  return { name: "snaptrade/snaptrade-abruf.json", text: JSON.stringify(snapshot, null, 1) + "\n", rows: activities.length };
}
