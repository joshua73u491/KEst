import { dec, ZERO, type Dec } from "../../decimal.js";
import type { Security, SynthEvent } from "../model.js";
import { cell, dmy, uuidOf, type RenderContext, type RenderedFile } from "./util.js";

/**
 * DEGIRO-Exporte „Transaktionen“ (17 Spalten) und „Kontoübersicht“ (12 Spalten) als CSV, neueste Buchung oben,
 * Datum TT-MM-JJJJ, Uhrzeit hh:mm, Zahlen mit Dezimalkomma ohne Tausenderpunkt (in Anführungszeichen).
 * Belegt durch die Beispiel- und Testdateien von degiro-portfolio (examples/transactions.csv, englisch) und libdegiro
 * (test/fixtures/Account.csv französisch, Account-en.csv englisch), Stand 20.11.2026. Die deutsche und französische
 * Kopfzeile der Transaktionen ist nachgebildet (gleiche Spalten, Übersetzung nicht belegt); die App erkennt die Dateien
 * am Spaltenlayout, nicht an der Sprache.
 */

export type DegiroLanguage = "de" | "en" | "fr";
export const DEGIRO_LANGUAGES: DegiroLanguage[] = ["de", "en", "fr"];

const TX_HEADER: Record<DegiroLanguage, string> = {
  en: "Date,Time,Product,ISIN,Reference exchange,Venue,Quantity,Price,,Local value,,Value EUR,Exchange rate,AutoFX Fee,Transaction and/or third party fees EUR,Total EUR,Order ID",
  de: "Datum,Uhrzeit,Produkt,ISIN,Referenzbörse,Ausführungsort,Anzahl,Kurs,,Wert in Lokalwährung,,Wert in EUR,Wechselkurs,AutoFX-Gebühr,Transaktionskosten und/oder Kosten Dritter EUR,Gesamt EUR,Order-ID",
  fr: "Date,Heure,Produit,Code ISIN,Bourse de référence,Lieu d'exécution,Quantité,Cours,,Valeur locale,,Valeur EUR,Taux de change,Frais AutoFX,Frais de transaction et/ou de tiers EUR,Total EUR,ID Ordre",
};
const ACCOUNT_HEADER: Record<DegiroLanguage, string> = {
  en: "Date,Time,Value date,Product,ISIN,Description,FX,Change,,Balance,,Order Id",
  de: "Datum,Uhrzeit,Wertstellungsdatum,Produkt,ISIN,Beschreibung,FX,Änderung,,Saldo,,Auftrag ID",
  fr: "Date,Heure,Date de,Produit,Code ISIN,Description,FX,Mouvements,,Solde,,ID Ordre",
};

/** Beschreibungen in der Kontoübersicht (libdegiro, src/classify/matchers; Beispieldateien) */
const TEXT = {
  buy: { de: "Kauf", en: "Buy", fr: "Achat" },
  sell: { de: "Verkauf", en: "Sell", fr: "Vente" },
  fee: { de: "DEGIRO Transaktionsgebühr", en: "DEGIRO Transaction and/or third party fees", fr: "Frais de courtage" },
  dividend: { de: "Dividende", en: "Dividend", fr: "Dividende" },
  dividendTax: { de: "Dividendensteuer", en: "Dividend Tax", fr: "Impôts sur dividende" },
  fxOut: { de: "Währungswechsel (Ausbuchung)", en: "FX Debit", fr: "Opération de change - Débit" },
  fxIn: { de: "Währungswechsel (Einbuchung)", en: "FX Credit", fr: "Opération de change - Crédit" },
  deposit: { de: "Einzahlung", en: "Deposit", fr: "Dépôt" },
  interest: { de: "Flatex Interest Income", en: "Flatex Interest Income", fr: "Flatex Interest Income" },
  sweep: { de: "Degiro Cash Sweep Transfer", en: "Degiro Cash Sweep Transfer", fr: "Degiro Cash Sweep Transfer" },
} as const;

const VENUE: Record<string, [reference: string, venue: string]> = {
  US: ["NDQ", "XNAS"],
  DE: ["XET", "XETA"],
  FR: ["EPA", "XPAR"],
  NL: ["EAM", "XAMS"],
  CH: ["SWX", "XSWX"],
  IE: ["XET", "XETA"],
  LU: ["XET", "XETA"],
};

/** Zahl im DEGIRO-Format: Dezimalkomma, ohne Tausenderpunkt */
const num = (v: Dec, places = 2) => v.toFixed(places).replace(".", ",");

interface AccountRow {
  date: string;
  time: string;
  valueDate: string;
  product: string;
  isin: string;
  description: string;
  fx: string;
  currency: string;
  amount: Dec;
  orderId: string;
}

export function renderDegiro(events: SynthEvent[], ctx: RenderContext, language: DegiroLanguage): RenderedFile[] {
  const tx: string[][] = [];
  const account: AccountRow[] = [];
  const secOf = (id: string): Security => {
    const s = ctx.securities.get(id);
    if (!s) throw new Error(`Wertpapier ${id} fehlt`);
    return s;
  };

  for (const e of events) {
    const time = e.datetime.slice(11, 16);
    if (e.kind === "trade") {
      const sec = secOf(e.securityId);
      const buy = e.side === "buy";
      const sign = buy ? -1 : 1;
      const local = dec(e.amountLocal).times(sign);
      const valueEur = dec(e.amountEur).times(sign);
      const foreign = sec.currency !== "EUR";
      const autoFx = foreign ? dec(e.fee).minus(1) : ZERO;
      const total = valueEur.minus(1).minus(autoFx);
      const [reference, venue] = VENUE[sec.country] ?? ["XET", "XETA"];
      const qty = dec(e.quantity).times(sign === -1 ? 1 : -1);
      tx.push([
        dmy(e.date), time, sec.name, sec.id, reference, venue, qty.toString(), num(dec(e.price), sec.assetClass === "CRYPTO" ? 4 : 2), sec.currency,
        num(local), sec.currency, num(valueEur), foreign ? num(dec(e.brokerFxRate), 4) : "", num(autoFx.negated()), "-1,00", num(total), e.orderId,
      ]);
      const verb = (buy ? TEXT.buy : TEXT.sell)[language];
      const priceText = `${dec(e.price).toString().replace(".", language === "en" ? "." : ",")} ${sec.currency}`;
      account.push({ date: e.date, time, valueDate: e.date, product: sec.name, isin: sec.id, description: `${verb} ${dec(e.quantity).toString()} ${sec.name}@${priceText} (${sec.id})`, fx: "", currency: sec.currency, amount: local, orderId: e.orderId });
      account.push({ date: e.date, time, valueDate: e.date, product: sec.name, isin: sec.id, description: TEXT.fee[language], fx: "", currency: "EUR", amount: dec("-1"), orderId: e.orderId });
      if (foreign) {
        // AutoFX: Ausgleich in Fremdwährung und Gegenbuchung in EUR (inklusive AutoFX-Gebühr)
        account.push({ date: e.date, time, valueDate: e.date, product: "", isin: "", description: TEXT.fxIn[language], fx: num(dec(e.brokerFxRate), 4), currency: sec.currency, amount: local.negated(), orderId: "" });
        account.push({ date: e.date, time, valueDate: e.date, product: "", isin: "", description: TEXT.fxOut[language], fx: num(dec(e.brokerFxRate), 4), currency: "EUR", amount: valueEur.minus(autoFx), orderId: "" });
      }
      continue;
    }
    if (e.kind === "dividend") {
      const sec = ctx.securities.get(e.securityId);
      const product = sec?.name ?? "Fiktiv Great Britain plc";
      const booked = e.date;
      account.push({ date: booked, time: "07:41", valueDate: e.date, product, isin: e.securityId, description: TEXT.dividend[language], fx: "", currency: e.currency, amount: dec(e.grossLocal), orderId: "" });
      if (!dec(e.withheldLocal).isZero()) {
        account.push({ date: booked, time: "07:41", valueDate: e.date, product, isin: e.securityId, description: TEXT.dividendTax[language], fx: "", currency: e.currency, amount: dec(e.withheldLocal).negated(), orderId: "" });
      }
      continue;
    }
    if (e.kind === "interest") {
      account.push({ date: e.date, time: "08:12", valueDate: e.date, product: "", isin: "", description: TEXT.interest[language], fx: "", currency: "EUR", amount: dec(e.amountEur), orderId: "" });
      continue;
    }
    if (e.special === "cash") {
      account.push({ date: e.date, time, valueDate: e.date, product: "", isin: "", description: TEXT.deposit[language], fx: "", currency: "EUR", amount: dec(e.amountLocal), orderId: "" });
      account.push({ date: e.date, time, valueDate: e.date, product: "", isin: "", description: TEXT.sweep[language], fx: "", currency: "EUR", amount: dec(e.amountLocal).negated(), orderId: "" });
      continue;
    }
    if (e.special === "rename") {
      // Umbenennung wie in degiro-portfolio/examples/transactions.csv: Zugang unter neuem Namen und Abgang zu 0,00
      const sec = secOf(e.securityId ?? "");
      const zero = ["0,00", sec.currency, "0,00", sec.currency, "0,00", "", "0,00", "", "0,00", ""];
      tx.push([dmy(e.date), "00:00", `${sec.name} (neu)`, sec.id, "DEG", "", e.quantity ?? "1", ...zero]);
      tx.push([dmy(e.date), "00:00", sec.name, sec.id, "DEG", "", `-${e.quantity ?? "1"}`, ...zero]);
      continue;
    }
    throw new Error(`DEGIRO: Ereignis ${e.special ?? e.type} wird nicht dargestellt`);
  }

  // Saldo je Währung in zeitlicher Folge, dann neueste Buchung oben (wie im Export)
  const balance = new Map<string, Dec>();
  const accountLines = account.map((r) => {
    const b = (balance.get(r.currency) ?? ZERO).plus(r.amount);
    balance.set(r.currency, b);
    return [dmy(r.date), r.time, dmy(r.valueDate), r.product, r.isin, r.description, r.fx, r.currency, num(r.amount), r.currency, num(b), r.orderId];
  });
  const csv = (header: string, rows: string[][]) => [header, ...[...rows].reverse().map((r) => r.map((c) => cell(c, ",")).join(","))].join("\n") + "\n";
  return [
    { name: `degiro/Transactions-${language}.csv`, text: csv(TX_HEADER[language], tx), rows: tx.length },
    { name: `degiro/Account-${language}.csv`, text: csv(ACCOUNT_HEADER[language], accountLines), rows: accountLines.length },
  ];
}

export const degiroOrderId = (id: string) => uuidOf(`dg|${id}`);
