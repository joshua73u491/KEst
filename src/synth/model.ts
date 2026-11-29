/**
 * Kanonisches Format der erfundenen Testdaten (Schritt 5.3). Eine Simulation erzeugt diese Ereignisse; daraus entstehen
 * die Dateien je Broker (`src/synth/render/`) und die erwarteten Werte (`src/synth/oracle.ts`). Gespeichert als JSONL
 * (eine Zeile je Ereignis): schnell zu streamen, zu durchsuchen und zu vergleichen, ohne die Brokerformate zu lesen.
 *
 * Alle Beträge sind Dezimalzahlen als Text (Punkt als Dezimalzeichen), wie im übrigen Rechenkern.
 */

export type SynthBroker = "tr" | "ibkr" | "degiro" | "snaptrade";

/** Anlageklasse wie bei Trade Republic; daraus folgt der Steuertopf */
export type AssetClass = "STOCK" | "FUND" | "CRYPTO" | "DERIVATIVE" | "OPTION";

export interface Security {
  /** ISIN (mit gültiger Prüfziffer) bzw. Kürzel bei Krypto, Kontraktname bei Optionen */
  id: string;
  name: string;
  symbol: string;
  assetClass: AssetClass;
  /** Handelswährung */
  currency: string;
  /** Land der ISIN; leer bei Krypto */
  country: string;
  /** Dividende je Stück und Jahr in Handelswährung (0 = keine) */
  dividendPerYear: string;
  /** Ausschüttungen je Jahr (1, 2 oder 4) */
  dividendFrequency: number;
  /** einbehaltene Quellensteuer als Anteil (z. B. 0.15) */
  withholdingRate: string;
  /** Startkurs in Handelswährung */
  startPrice: string;
}

interface Base {
  /** fortlaufende ID, eindeutig je Datensatz */
  id: string;
  broker: SynthBroker;
  /** Depot, wie es die App benennt (z. B. TR, IBKR U0000000, DEGIRO, SnapTrade DEGIRO Depot ****1234) */
  depot: string;
  /** JJJJ-MM-TT */
  date: string;
  /** JJJJ-MM-TTThh:mm:ss */
  datetime: string;
  /** steuerlich ohne Bedeutung oder bewusst nicht berechenbar (realistische Variante) */
  special?: SpecialKind;
}

export type SpecialKind =
  | "cash"
  | "card"
  | "saveback"
  | "split"
  | "maturity"
  | "taxOptimization"
  | "fx"
  | "fee"
  | "rename"
  | "weekendDividend"
  | "noTreatyDividend"
  | "cfd"
  | "fundDistribution";

export interface TradeEvent extends Base {
  kind: "trade";
  securityId: string;
  side: "buy" | "sell";
  quantity: string;
  /** Kurs je Stück in Handelswährung */
  price: string;
  currency: string;
  /** Kurswert in Handelswährung (ohne Spesen, positiv) */
  amountLocal: string;
  /** Spesen in `feeCurrency` (positiv) */
  fee: string;
  feeCurrency: string;
  /**
   * Kurswert und Spesen in EUR nach der Regel des Brokers (EStR 2000 Rz 6201c): Trade Republic und DEGIRO mit AutoFX
   * tauschen tatsächlich um (EUR-Betrag aus dem Export), IBKR, DEGIRO ohne AutoFX und SnapTrade in Fremdwährung zum
   * EZB-Kurs am Handelstag.
   */
  amountEur: string;
  feeEur: string;
  /** Kurs des Brokers für den Umtausch (Einheiten Fremdwährung je EUR), leer bei EUR */
  brokerFxRate: string;
  orderId: string;
  /** nur Optionen (IBKR) */
  option?: { conid: string; underlying: string; putCall: "P" | "C"; strike: string; expiry: string; multiplier: string; openClose: "O" | "C"; expired: boolean };
}

export interface DividendEvent extends Base {
  kind: "dividend";
  securityId: string;
  currency: string;
  quantityHeld: string;
  grossLocal: string;
  withheldLocal: string;
  /** Brutto und Quellensteuer in EUR, wie die App sie rechnen muss (EZB-Kurs am Zuflusstag bzw. EUR) */
  grossEur: string;
  withheldEur: string;
  /** anrechenbar vor dem Verlustausgleich: einbehalten, höchstens DBA-Satz */
  creditableEur: string;
  /** Kurs des Brokers (EUR je Einheit, wie Trade Republic `fx_rate`), leer bei EUR */
  brokerFxRate: string;
  /** Betrag und Steuer in EUR, wie Trade Republic sie ausweist (gerundet) */
  brokerGrossEur: string;
  brokerWithheldEur: string;
  fund: boolean;
}

export interface InterestEvent extends Base {
  kind: "interest";
  currency: string;
  amountLocal: string;
  amountEur: string;
  /** bank = Zinsen aus Geldeinlagen (KZ 861), broker = Broker-Zinsen (Einstellung, Standard KZ 863) */
  source: "bank" | "broker";
}

/** Buchung ohne Steuerwirkung oder Sonderfall: Einzahlung, Kartenzahlung, Split, Währungswechsel … */
export interface OtherEvent extends Base {
  kind: "other";
  type: string;
  securityId?: string;
  currency: string;
  amountLocal: string;
  quantity?: string;
  description: string;
}

export type SynthEvent = TradeEvent | DividendEvent | InterestEvent | OtherEvent;

/** Erwartete Werte je Jahr über alle Depots des Datensatzes (unabhängig von der App gerechnet, `src/synth/oracle.ts`) */
export interface ExpectedYear {
  /** Kennzahlen der E1kv wie in `src/yearReport.ts` (ungerundet, Dezimaltext) */
  kz994: string;
  kz892: string;
  kz995: string;
  kz896: string;
  kz174: string;
  kz176: string;
  /** Dividenden brutto und Broker-Zinsen (Einstellung KZ 863) */
  kz863: string;
  /** anrechenbare Quellensteuer nach dem Verlustausgleich */
  kz998: string;
  /** Zinsen aus Geldeinlagen (25 %) */
  kz861: string;
  /** Optionen zum Tarif */
  kz857: string;
  /** Broker-Zinsen (IBKR, SnapTrade), enthalten in KZ 863 */
  brokerInterestEur: string;
  /** Dividenden von Aktien brutto in EUR */
  dividendsGrossEur: string;
  /** anrechenbare Quellensteuer je Dividende vor dem Verlustausgleich, Summe */
  dividendsCreditableEur: string;
  taxableBaseEur: string;
  /** Steuer im 27,5 %-Topf nach Anrechnung */
  tax275Eur: string;
  /** Steuer auf KZ 861 */
  tax25Eur: string;
  feesEur: string;
  /** Anzahl Verkäufe (Wertpapiere und Schließungen von Optionen) */
  sales: number;
  dividends: number;
  interest: number;
}

export interface ExpectedPosition {
  depot: string;
  isin: string;
  quantity: string;
  costEur: string;
}

export interface ExpectedDerivative {
  depot: string;
  contract: string;
  /** negativ bei Short */
  quantity: string;
  /** Short: erhaltene Prämie abzüglich Spesen (EUR) */
  basisEur: string;
}

export interface Expected {
  format: "kest-synth-expected";
  version: 1;
  /** true: alle Werte sind exakt prüfbar (Variante „clean“); false: Sonderfälle sind nicht enthalten */
  exact: boolean;
  /** Einstellungen, für die die Werte gelten */
  settings: { brokerInterestKz: "863"; derivativesTreatment: "tariff"; taxSimpleSince: "" };
  years: Record<string, ExpectedYear>;
  /** offene Positionen am Ende, sortiert nach Depot und ISIN */
  positions: ExpectedPosition[];
  openDerivatives: ExpectedDerivative[];
  /** Sonderfälle, die die App melden muss (Variante „realistic“) */
  specials: number;
}
