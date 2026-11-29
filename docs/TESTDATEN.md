# Erfundene Testdaten (Schritt 5.3)

Große, erfundene Datensätze in den echten Exportformaten von Trade Republic, IBKR, DEGIRO und SnapTrade, dazu ein unabhängig gerechnetes Soll-Ergebnis. Damit lässt sich die App an zehntausenden Buchungen prüfen, ohne echte Broker-Daten zu verwenden.

**Alles ist erfunden:** Wertpapiernamen beginnen mit „Fiktiv“, ISINs haben eine gültige Prüfziffer, tragen aber die Kennung `9F…`, `0F…` bzw. `000F…` und gehören zu keinem echten Papier. Kurse und Wechselkurse sind simuliert. Echte Daten gehören weiterhin nur nach `data/private/`. Das Skript verweigert das Schreiben dorthin.

## Schnellstart

```powershell
npm run datasets -- --pruefen
```

Das erzeugt die Größen S, M und L in beiden Varianten unter `data/synthetic/` und lässt die App jeden Datensatz rechnen. Weitere Aufrufe:

```powershell
npm run datasets -- --groesse XL --variante clean --pruefen
```

```powershell
npm run datasets -- --groesse M --seed 7 --broker tr,ibkr
```

```powershell
npm run datasets -- --nur-pruefen data/synthetic/L-clean-s1
```

`data/synthetic/` steht in `.gitignore`. Derselbe Seed ergibt byte-gleiche Dateien, also lässt sich jeder Datensatz jederzeit neu erzeugen.

## Größen

| Größe | Zeitraum | Ausführungen je Broker und Jahr | Aktien | Buchungen (alle Broker) | Brokerdateien | Erzeugen | App: Import / Jahresauswertung |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S | 2025–2026 | 60 | 15 | rund 750 | 0,7 MB | 0,1 s | 0,03 s / 0,01 s |
| M | 2022–2026 | 300 | 30 | rund 7.100 | 6,3 MB | 0,6 s | 0,3 s / 0,2 s |
| L | 2017–2026 | 1.500 | 60 | rund 64.000 | 56 MB | 4,4 s | 2,5 s / 4,1 s (10 Jahre) |
| XL | 2007–2026 | 6.000 | 120 | rund 498.000 | 427 MB (594 MB mit `events.jsonl`) | 36 s | 19 s / 69 s (20 Jahre) |

Gemessen am 29.11.2026 auf dem Entwicklungsrechner; alle sauberen Datensätze stimmen exakt mit dem Soll-Ergebnis überein, auch XL. Die Jahresauswertung rechnet für jedes Jahr die Bestände über die ganze Historie neu, die Zeit wächst also mit Jahren × Buchungen. XL lief erst nach der Korrektur in „Funde“, Punkt 2.

Dazu kommen ETFs aus Irland und Luxemburg (eines je fünf Aktien, mindestens zwei), zwei Kryptowährungen und zwei Turbos (beide nur bei Trade Republic gehandelt) sowie bei IBKR in etwa jedem zweiten Monat ein Stillhalter-Put.

## Ordner eines Datensatzes

`data/synthetic/<Größe>-<Variante>-s<Seed>/`, zum Beispiel `M-clean-s1/`:

| Datei | Inhalt |
| --- | --- |
| `manifest.json` | Beschreibung: Größe, Seed, Variante, Zeitraum, Depots, Formate, Zählungen, Brokerdateien mit Zeilen, Bytes und SHA-256 |
| `events.jsonl` | **kanonisches Format**: eine JSON-Zeile je Buchung, nach Zeitpunkt sortiert |
| `expected.json` | Soll-Ergebnis je Jahr (alle Kennzahlen, Steuer, Gebühren, Zählungen), offene Positionen und Optionen am Ende |
| `universe.json` | die Wertpapiere (ISIN, Name, Währung, Land, Dividende, Quellensteuer) |
| `ezb-kurse.csv` | EZB-Referenzkurse USD, CHF, GBP im Format `eurofxref-hist.csv` |
| `tr/`, `ibkr/`, `degiro/`, `snaptrade/` | die Brokerdateien im echten Format, so wie man sie in die App lädt |

Zusätzlich liegt `data/synthetic/index.json` mit allen Datensätzen und ihren Zählungen im Ordner.

## Kanonisches Format (`events.jsonl`)

Für die weitere Verarbeitung ist `events.jsonl` der schnellste Weg: zeilenweise lesbar (auch bei Hunderten MB), ohne die vier Brokerformate zu kennen, mit `grep` oder `jq` durchsuchbar. Alle Beträge sind Dezimaltext mit Punkt, wie im Rechenkern. Typen: `src/synth/model.ts`.

Gemeinsame Felder: `id` (eindeutig, Präfix = Broker), `broker` (`tr`, `ibkr`, `degiro`, `snaptrade`), `depot` (wie die App es benennt, z. B. `IBKR U9000001`), `date`, `datetime`, optional `special` (Sonderfall, siehe unten).

| `kind` | wichtige Felder |
| --- | --- |
| `trade` | `securityId` (ISIN, bei Optionen der Kontraktname), `side`, `quantity`, `price`, `currency`, `amountLocal`, `fee`, `feeCurrency`, `amountEur` und `feeEur` **nach der Regel des Brokers** (EStR 2000 Rz 6201c: Trade Republic und DEGIRO-AutoFX tatsächlich umgerechnet, IBKR und SnapTrade zum EZB-Kurs am Handelstag), `brokerFxRate`, `orderId`, bei Optionen `option` (conid, Basiswert, Put/Call, Strike, Verfall, Multiplikator, Eröffnung/Schließung, verfallen) |
| `dividend` | `securityId`, `currency`, `quantityHeld`, `grossLocal`, `withheldLocal`, `grossEur`, `withheldEur`, `creditableEur` (einbehalten, höchstens DBA-Satz), bei Trade Republic `brokerFxRate`, `brokerGrossEur`, `brokerWithheldEur` |
| `interest` | `amountEur`, `source` (`bank` = KZ 861, `broker` = Einstellung, Standard KZ 863) |
| `other` | Ein- und Auszahlungen, Kartenzahlungen und Sonderfälle: `type`, `amountLocal`, `description` |

Beispiel (Node, zeilenweise):

```js
import { createInterface } from "node:readline";
import { createReadStream } from "node:fs";
for await (const line of createInterface({ input: createReadStream("data/synthetic/L-clean-s1/events.jsonl") })) {
  const e = JSON.parse(line);
  if (e.kind === "trade" && e.side === "sell") { /* … */ }
}
```

## Soll-Ergebnis (`expected.json`)

`src/synth/oracle.ts` rechnet direkt aus den Ereignissen, ohne die Importer der App: gleitender Durchschnittspreis je Depot und Wertpapier, Ergebnis je Verkauf getrennt nach Topf (KZ 994/892, 995/896, 174/176), Stillhalterprämie bei Verfall zum Tarif (KZ 857), KZ 863 aus Dividenden und Broker-Zinsen, KZ 998 nach dem Verlustausgleich (Annahme im README), KZ 861, Steuer 27,5 % und 25 %, Gebühren, Anzahl der Verkäufe, Dividenden und Zinsbuchungen je Jahr, offene Positionen und Optionen am Ende. Werte sind ungerundet. Sie gelten für die Standardeinstellungen: nicht steuereinfach, Derivate zum Tarif, Broker-Zinsen in KZ 863.

`src/synth/verify.ts` lädt die Brokerdateien wie die Web-App (Zusammenführen über `combine`, EZB-Kurse aus `ezb-kurse.csv`), rechnet jedes Jahr mit `computeYear` und vergleicht alles mit einer Toleranz von 10⁻⁹ €. In der Variante „clean“ darf die App außerdem keine Hinweise „nicht berechnet“ geben, außer dem ETF-Hinweis (KZ 937) und dem Hinweis, dass für KZ 857 das sonstige Einkommen fehlt.

## Formate je Broker

| Broker | Dateien | Belegt durch |
| --- | --- | --- |
| Trade Republic | eine CSV in einer von drei Varianten (Seed bestimmt sie): Komma mit Anführungszeichen und `mcc_code`, Komma ohne Anführungszeichen, Semikolon mit `value_date`. Zeitstempel UTC mit Mikrosekunden, Stückzahl mit 10 Nachkommastellen, Kauf mit negativem Betrag, Verkauf mit negativer Stückzahl, Steuer negativ in `tax`, Fremdwährungsdividende mit `original_amount`, `original_currency`, `fx_rate`. Sparplan-Bruchstücke, Krypto (Kürzel statt ISIN), Turbos | anonymisierte echte Exporte in den Tests von Portfolio Performance (TransactionExport01–06.csv) |
| IBKR | Activity Flex Query (XML), eine Datei je Kalenderjahr: Trades mit vollem Attributsatz (`dateTime="JJJJMMTT;hhmmss"`, Kommission negativ), Stillhalter-Puts mit Verfall als `BookTrade` zu 0 und `notes="Ep"`, CashTransactions (Dividende und Quellensteuer getrennt, Zahltag 20:20 Uhr, Broker-Zinsen, Einzahlungen), OpenPositions zum Jahresende, ConversionRates je Handelstag. Wahlweise Zusammenfassungen je Auftrag (`ibkrOrderRows`) | anonymisierte echte Flex-Dateien im IBKR-Importer von Portfolio Performance |
| DEGIRO | „Transaktionen“ und „Kontoübersicht“ als CSV auf Deutsch, Englisch oder Französisch (Seed bestimmt die Sprache), neueste Buchung oben, Dezimalkomma, AutoFX mit Gebühr und Währungswechsel-Zeilen, Dividende und Dividendensteuer, Flatex-Zinsen, Cash Sweep, laufender Saldo je Währung | degiro-portfolio (examples/transactions.csv), libdegiro (test/fixtures/Account.csv, Account-en.csv). Die deutsche und französische Kopfzeile der Transaktionen ist nachgebildet; die App erkennt die Datei am Spaltenlayout |
| SnapTrade | Abruf als JSON wie `npm run sync -- --snaptrade`: BUY/SELL mit ISIN in der Beschreibung, DIVIDEND und TAX, INTEREST, CONTRIBUTION, FIGI je Wertpapier | OpenAPI von SnapTrade (UniversalActivity) |

## Varianten

**clean:** nur Buchungen, die die App exakt rechnen kann. Prüfung: alle Kennzahlen jedes Jahres, Bestände und offene Optionen stimmen mit dem Soll-Ergebnis überein.

**realistic:** zusätzlich Sonderfälle aus echten Exporten, etwa 2 % der Ausführungen. Die App darf sie nicht still rechnen. Die Prüfung verlangt je Sonderfall mindestens einen passenden Hinweis. Die Werte in `expected.json` sind dann nur ein Richtwert ohne die Sonderfälle (`exact: false`).

| Sonderfall | Broker | erwartete Reaktion der App |
| --- | --- | --- |
| Saveback (`CASH/BENEFITS_SAVEBACK`) | Trade Republic | Hinweis „Unbekannter Buchungstyp“ |
| Split (`CORPORATE_ACTION/SPLIT`, SnapTrade `SPLIT`) | Trade Republic, SnapTrade | Hinweis; spätere Verkäufe der Position werden nicht gerechnet |
| Fälligkeit einer Anleihe (`CASH/FINAL_MATURITY`) | Trade Republic | Hinweis „Unbekannter Buchungstyp“ |
| Steueroptimierung (`CASH/TAX_OPTIMIZATION`) | Trade Republic | Hinweis „Unbekannter Buchungstyp“ |
| Fondsausschüttung (`CASH/DISTRIBUTION`) | Trade Republic | Hinweis nach § 186 InvFG, nicht berechnet |
| Dividende am Samstag in USD | Trade Republic, IBKR, DEGIRO, SnapTrade | kein EZB-Kurs am Zahltag, nicht berechnet |
| Dividende aus Großbritannien mit Quellensteuer | IBKR, DEGIRO, SnapTrade | Dividende zählt, Quellensteuer nicht angerechnet (DBA-Satz nicht hinterlegt), Hinweis |
| CFD | IBKR | Hinweis „Differenzkontrakte werden noch nicht berechnet“ |
| Devisentausch (`assetCategory="CASH"`) | IBKR | Hinweis zu Fremdwährungsgewinnen |
| Umbenennung (Zu- und Abgang zu 0,00) | DEGIRO | zwei Hinweise „Buchung ohne Kurswert“, spätere Verkäufe nicht gerechnet |

## Funde

Die Datensätze haben beim Aufbau drei Fehler in der App gezeigt. Alle sind mit Test behoben:

1. **IBKR: Uhrzeit ging verloren.** Neuere Flex Queries haben kein Feld `tradeTime`, die Uhrzeit steht in `dateTime="20230210;071526"`. Der Import las dann 00:00:00, und Kauf und Verkauf desselben Tages standen in falscher Reihenfolge (Bestand und Gewinn falsch). Jetzt wird die Uhrzeit aus `dateTime` genommen, `tradeTime` hat Vorrang.
2. **Absturz ab etwa 120.000 Buchungen.** Das Zusammenführen der Dateien und einige Summen nutzten `push(...liste)` bzw. `D.sum(ZERO, ...werte)`. JavaScript bricht dabei ab etwa 120.000 Elementen mit „Maximum call stack size exceeded“ ab. Jetzt läuft beides in Schleifen (`sumOf` in `src/decimal.ts`).
3. Generator: zwei gleichartige Sonderfälle am selben Zahltag wurden vom Broker-Import richtig zu einer Dividende zusammengefasst; der Generator legt sie jetzt auf verschiedene Tage.

## Grenzen

- Die Simulation kennt keine Kapitalmaßnahmen, die die App rechnen müsste (die App rechnet sie bisher nicht; sie sind nur als Sonderfall enthalten), keine Fondsausschüttungen oder ausschüttungsgleichen Erträge, keine Konten mit KESt-Abzug („steuereinfach seit“) und keine Ausübung oder Zuteilung von Optionen.
- Trade Republic rechnet Dividenden mit einem Kurs 0,3 % unter dem EZB-Kurs um. Das ist ein gewählter Wert, kein gemessener.
- Gebühren sind vereinfacht: Trade Republic und DEGIRO 1 € je Ausführung (DEGIRO zusätzlich 0,25 % AutoFX), IBKR 0,05 %, mindestens 1 in Handelswährung, SnapTrade 0.
- Die Formate entsprechen den belegten Beispielen. Felder, die die Beispiele nicht zeigen, sind plausibel ergänzt und als solche nicht belegt.

## Code

| Datei | Aufgabe |
| --- | --- |
| `src/synth/random.ts` | Zufall mit Seed (sfc32), EZB-Kalender (Wochenende, TARGET-Feiertage, Ostern), ISIN-Prüfziffer |
| `src/synth/market.ts` | Wertpapiere und Kursverläufe, EZB-Kurse |
| `src/synth/simulate.ts` | Depotverlauf je Broker, Sonderfälle |
| `src/synth/oracle.ts` | Soll-Ergebnis |
| `src/synth/render/*.ts` | Brokerdateien |
| `src/synth/dataset.ts` | Datensatz zusammensetzen, Manifest |
| `src/synth/verify.ts` | App rechnen lassen und vergleichen |
| `scripts/datasets.ts` | `npm run datasets` |
| `test/synth.test.ts` | Massentest (S je Broker, alle Varianten, fünf Seeds, Größe M, realistische Variante) |
