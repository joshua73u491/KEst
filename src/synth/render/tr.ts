import { dec } from "../../decimal.js";
import type { SynthEvent } from "../model.js";
import { BOND_ISIN } from "../simulate.js";
import { cell, fixed, negate, uuidOf, type RenderContext, type RenderedFile } from "./util.js";

/**
 * Trade-Republic-Transaktionsexport (Profil → Kontoauszüge → Transaktionsexport). Spalten, Typen und Zahlenformate wie
 * in den echten, anonymisierten Beispielen in den Tests von Portfolio Performance (TransactionExport01–06.csv,
 * name.abuchen.portfolio.tests/…/traderepublic, Stand 10.10.2026):
 * - `comma-quoted`: Komma, jede Zelle in Anführungszeichen, Spalte mcc_code (TransactionExport02)
 * - `comma`: Komma ohne Anführungszeichen (TransactionExport05)
 * - `semicolon`: Semikolon, Spalte value_date statt mcc_code (TransactionExport01)
 * Zeitstempel in UTC mit Mikrosekunden, Stückzahlen mit 10 Nachkommastellen, Kauf mit negativem Betrag, Verkauf mit
 * negativer Stückzahl, Steuer negativ in Spalte tax.
 */

export type TrDialect = "comma-quoted" | "comma" | "semicolon";
export const TR_DIALECTS: TrDialect[] = ["comma-quoted", "comma", "semicolon"];

const BASE = ["datetime", "date", "account_type", "category", "type", "asset_class", "name", "symbol", "shares", "price", "amount", "fee", "tax", "currency", "original_amount", "original_currency", "fx_rate", "description", "transaction_id"];
const COMMA_HEADER = [...BASE, "counterparty_name", "counterparty_iban", "payment_reference", "mcc_code"];
const SEMICOLON_HEADER = [...BASE, "value_date", "counterparty_name", "counterparty_iban", "payment_reference"];

type Row = Partial<Record<string, string>>;

export function renderTr(events: SynthEvent[], ctx: RenderContext, dialect: TrDialect, newestFirst = false): RenderedFile {
  const header = dialect === "semicolon" ? SEMICOLON_HEADER : COMMA_HEADER;
  const delimiter = dialect === "semicolon" ? ";" : ",";
  const priceDigits = dialect === "comma-quoted" ? 10 : 6;
  const rows: Row[] = [];

  for (const e of events) {
    const micro = String(parseInt(e.id.slice(-6), 36) % 1_000_000).padStart(6, "0");
    const base: Row = {
      datetime: `${e.datetime}.${micro}Z`,
      date: e.date,
      account_type: "DEFAULT",
      currency: "EUR",
      transaction_id: uuidOf(`tr|${e.id}`),
      value_date: e.date,
    };
    const sec = "securityId" in e && e.securityId ? ctx.securities.get(e.securityId) : undefined;
    if (e.kind === "trade") {
      if (!sec) throw new Error(`Wertpapier ${e.securityId} fehlt`);
      const buy = e.side === "buy";
      const qty = fixed(dec(e.quantity).toFixed(10), 10);
      rows.push({
        ...base,
        category: "TRADING",
        type: buy ? "BUY" : "SELL",
        asset_class: sec.assetClass,
        name: sec.name,
        symbol: sec.id,
        shares: buy ? qty : `-${qty}`,
        price: dec(e.price).toFixed(priceDigits),
        amount: buy ? negate(fixed(e.amountEur, 2)) : fixed(e.amountEur, 2),
        fee: negate(fixed(e.fee, 2)),
        description: `${buy ? "Buy" : "Sell"} trade ${sec.id} ${sec.name.toUpperCase()}, quantity: ${dec(e.quantity).toString()}`,
      });
      continue;
    }
    if (e.kind === "dividend") {
      if (!sec) throw new Error(`Wertpapier ${e.securityId} fehlt`);
      const foreign = e.currency !== "EUR";
      rows.push({
        ...base,
        datetime: `${e.date}T00:00:00.000000Z`,
        category: "CASH",
        type: e.fund ? "DISTRIBUTION" : "DIVIDEND",
        asset_class: sec.assetClass,
        name: sec.name,
        symbol: sec.id,
        shares: dec(e.quantityHeld).toFixed(10),
        amount: dec(e.brokerGrossEur).toFixed(6),
        tax: dec(e.brokerWithheldEur).isZero() ? "" : negate(dec(e.brokerWithheldEur).toFixed(2)),
        original_amount: foreign ? dec(e.grossLocal).toFixed(2) : "",
        original_currency: foreign ? e.currency : "",
        fx_rate: foreign ? e.brokerFxRate : "",
        description: `Cash Dividend for ISIN ${sec.id}`,
      });
      continue;
    }
    if (e.kind === "interest") {
      rows.push({ ...base, datetime: `${e.date}T00:00:00.000000Z`, category: "CASH", type: "INTEREST_PAYMENT", amount: dec(e.amountEur).toFixed(6), description: "Interest payment Booking" });
      continue;
    }
    // Geldbewegungen und Sonderfälle
    const amount = dec(e.amountLocal);
    switch (e.special ?? e.type) {
      case "cash":
        rows.push({ ...base, category: "CASH", type: "CUSTOMER_INPAYMENT", amount: amount.toFixed(6), description: `Customer ${uuidOf(`kunde|${e.depot}`)} inpayed net: ${amount.toFixed(6)} fee: 0.000000` });
        break;
      case "card":
        rows.push({ ...base, category: "CASH", type: "CARD_TRANSACTION", amount: amount.toFixed(6), description: e.description, mcc_code: "5411" });
        break;
      case "saveback":
        rows.push({ ...base, datetime: `${e.date}T00:00:00.000000Z`, category: "CASH", type: "BENEFITS_SAVEBACK", amount: amount.toFixed(6), description: `Saveback cash reward ${uuidOf(`sb|${e.id}`)} for reservation: ${uuidOf(`res|${e.id}`)}` });
        break;
      case "split": {
        const s = ctx.securities.get(e.securityId ?? "");
        rows.push({ ...base, datetime: `${e.date}T00:00:00.000000Z`, category: "CORPORATE_ACTION", type: "SPLIT", asset_class: s?.assetClass ?? "STOCK", name: s?.name ?? "", symbol: e.securityId ?? "", shares: dec(e.quantity ?? "0").toFixed(10), currency: "", description: `SPLIT ${e.securityId ?? ""}` });
        break;
      }
      case "maturity":
        rows.push({ ...base, datetime: `${e.date}T00:00:00.000000Z`, category: "CASH", type: "FINAL_MATURITY", asset_class: "BOND", name: "Fiktiv Anleihe", symbol: BOND_ISIN, shares: dec(e.amountLocal).toFixed(10), amount: amount.toFixed(6) });
        break;
      case "taxOptimization":
        rows.push({ ...base, datetime: `${e.date}T00:00:00.000000Z`, category: "CASH", type: "TAX_OPTIMIZATION", amount: "0.000000", tax: amount.toFixed(2), description: "Tax Optimisation" });
        break;
      default:
        throw new Error(`Trade Republic: Ereignis ${e.special ?? e.type} wird nicht dargestellt`);
    }
  }

  const ordered = newestFirst ? [...rows].reverse() : rows;
  const always = dialect === "comma-quoted";
  const line = (values: string[]) => values.map((v) => cell(v, delimiter, always)).join(delimiter);
  const text = [line(header), ...ordered.map((r) => line(header.map((h) => r[h] ?? "")))].join("\n") + "\n";
  return { name: `tr/transaktionsexport-${dialect}.csv`, text, rows: rows.length };
}
