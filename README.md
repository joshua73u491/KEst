# KESt-Rücklage-App

Rechnet für Anleger in Österreich mit einem **nicht steuereinfachen Broker** (Trade Republic, IBKR, DEGIRO …) laufend die Kapitalertragsteuer aus und zeigt, wie viel man zurücklegen muss. So ist das Geld da, wenn der Steuerbescheid kommt.

Die App ist ein **Berechnungstool**: Sie gibt keine Steuer- und keine Anlageberatung.

Produktplan: https://claude.ai/artifact/Pz2JTUN4Bq72zbGKMx254i

## Stand: Phase 1 – Rechenkern

| Modul | Was es rechnet |
| --- | --- |
| `src/fx.ts` | Umrechnung in EUR zum EZB-Referenzkurs; austauschbare Kursquelle (`RateSource`), Einlesen der EZB-Kursdateien |
| `src/web/loadRates.ts` | Abruf der EZB-Referenzkurse in der Web-App (nur Währung und Zeitraum) |
| `src/history.ts` | Lokale Steuerhistorie: Dateien und Einstellungen, Zusammenführen mehrerer Dateien und Broker (Duplikate über die Transaktions-ID), Backup als JSON |
| `src/web/storage.ts` | Dauerhafte Speicherung der Historie im Browser (IndexedDB) |
| `src/check.ts` | Prüfassistent „Buchungen prüfen“ (`checkBookings`): Hinweise mit Schweregrad über alle gespeicherten Buchungen |
| `src/derivatives.ts` | Nicht verbriefte Derivate (Optionen, Futures): Long/Short je Kontrakt, Stillhalter, Verfall, Glattstellung, Ausübung/Zuteilung; Tarif (KZ 857) oder 27,5 % (Einstellung) |
| `src/costBasis.ts` | Gleitender Durchschnittspreis je ISIN und Depot (§ 27a Abs 4 Z 3 EStG) |
| `src/basket275.ts` | 27,5 %-Topf: KZ 994, 892, 863, 998, Verlustausgleich, Quellensteuer-Anrechnung |
| `src/treaty.ts` | DBA-Höchstsätze für Quellensteuer auf Dividenden je Land, mit Link auf den Abkommenstext im RIS |
| `src/tariff.ts` | Einkommensteuertarif 2024 bis 2026 (BMF) und Mehrsteuer aus tarifbesteuerten Derivaten (KZ 857) |
| `src/reserve.ts` | Soll-Rücklage inkl. Sicherheitspuffer |
| `src/sollTimeline.ts` | Soll je Steuerjahr bis heute; im laufenden Jahr auch der Höchststand an allen bisherigen Buchungstagen |
| `src/setup.ts`, `src/web/setupWizard.ts` | Einrichtungsassistent: Anleitung zum Export je Broker (mit Platz für Screenshots), Sofortprüfung der Datei, drei Fragen |
| `src/simulator.ts` | Verkaufs-Simulator (Gewinn mit gleitendem Durchschnitt, Steuer des Jahres ohne und mit dem Verkauf, Soll vorher und nachher) und Kauf-Check (Guthaben nach Abzug der Rücklage) |
| `src/e1kvReport.ts`, `src/rules.ts` | E1kv-Bericht als PDF (ohne Bibliothek, im Browser) und CSV (Excel, Strichpunkt): Kennzahlen, Steuer und Soll, Einstellungen, Belegliste mit Fundstellen, nicht Berechnetes, Regelversion, Hinweis „Berechnungstool, keine Steuerberatung“ |
| `src/pwa/files.ts`, `src/pwa/png.ts`, `scripts/build-web.ts` | Installierbare Web-App: Manifest, Service Worker (offline), Symbole als PNG/SVG, Content-Security-Policy, Header für statisches Hosting |
| `src/sync/ibkrFlexService.ts`, `src/sync/relay.ts`, `src/sync/webSync.ts` | Automatischer IBKR-Abruf über den Flex Web Service (Token und Query-ID): Kern, zustandsloses Relay für die Web-App (IBKR erlaubt kein CORS), Abruf aus der Web-App |
| `src/sync/snaptrade.ts`, `src/import/snaptrade.ts` | SnapTrade Personal: signierter Abruf aller Anlagekonten und Aktivitäten, Schnappschuss als JSON, Zuordnung zum Datenmodell |
| `src/mcp/tools.ts`, `src/mcp/server.ts` | MCP-Add-on: dieselben Funktionen als Werkzeuge für Claude, lokaler Server über stdio (`npm run mcp`) |
| `src/reminders.ts` | Erinnerungen mit dem Stichtag als Eingabe: Fehlbetrag in der Rücklage, letzter Import älter als 30 Tage, Frist der Steuererklärung, Verlustausgleich im November/Dezember |
| `src/ledger.ts` | Rücklagen-Ledger: Ist-Einträge (Datum, Marktwert, Ort, Notiz), bezahlte Jahre, Soll gegen Ist mit Freigabe erst nach dem 31.12., Kriterien-Check der gewählten Anlage |
| `src/import/tradeRepublic.ts` | Import des Trade-Republic-Transaktionsexports (CSV, seit April 2026) |
| `src/import/ibkrFlex.ts` | Import einer IBKR Activity Flex Query (XML): Trades, CashTransactions, OpenPositions |
| `src/import/degiro.ts` | Import der DEGIRO-Exporte „Transaktionen“ und „Kontoübersicht“ (CSV), erkannt am Spaltenlayout in jeder Sprache |
| `src/import/model.ts`, `src/import/readAny.ts` | Gemeinsames Datenmodell aller Importe; Erkennung des Brokers am Dateiinhalt |
| `src/import/xml.ts` | Minimaler XML-Leser ohne Abhängigkeiten (Node und Browser) |
| `src/yearReport.ts` | Jahresauswertung: Bestände über die ganze Historie, Kennzahlen und Steuer fürs gewählte Jahr; Dividenden mit Quellensteuer; Erträge ab „steuereinfach seit“ getrennt als endbesteuert |

Phase 1 ist umgesetzt (Schritte 1.1 bis 1.5), Gate 1 freigegeben (20.11.2026). Phase 2: Schritte 2.1 (nicht verbriefte Derivate), 2.2 (Tarif-Schätzung), 2.3 (Rücklagen-Ledger) und 2.4 (Warnen und erinnern) umgesetzt. Gate 2: Die offenen Fragen an Steuerberater und Anwalt stehen in `docs/FRAGEN-STEUERBERATER-ANWALT.md`; Joshua lässt sie parallel klären und hat den Weiterbau freigegeben (20.11.2026). Phase 3: 3.1 (Einrichtungsassistent), 3.2 (DEGIRO-Import) 3.3 (Verkaufs-Simulator und Kauf-Check) 3.4 (E1kv-Bericht als PDF und CSV) und 3.5 (installierbare Web-App) umgesetzt.

**Installierbare Web-App:** `npm run build:web` erzeugt neben `dist/kest-app.html` den Ordner `dist/pwa/` für statisches Hosting mit HTTPS. Die App lässt sich installieren und läuft nach dem ersten Besuch offline. Sie lädt keine Schriften von Google, und eine Content-Security-Policy erlaubt nur das eigene Skript und die EZB-Datenschnittstelle. Anleitung und offene Entscheidungen: `docs/HOSTING.md`.

**Gate 3:** Testanleitung für die Testgruppe in `docs/TESTGRUPPE.md`.

**Automatischer Abruf (Phase 4, auf Joshuas Wunsch):** IBKR über den offiziellen Flex Web Service. Auf der Kommandozeile `npm run sync`, in der Web-App über ein Relay (`npm run relay`, lokal). DEGIRO, Trading 212 und weitere über SnapTrade Personal (eigenes kostenloses Konto des Nutzers, `npm run sync -- --snaptrade` oder Relay). Trade Republic bleibt beim CSV-Export. Details und Entscheidungen: `docs/AUTOMATISCHER-ABRUF.md`.

**MCP-Add-on (Phase 5):** `npm run mcp` startet einen lokalen MCP-Server mit den Funktionen der App als Werkzeuge für Claude (Import, Steuer, Rücklage, Simulator, Kauf-Check, Prüfassistent, Bericht, Einstellungen, automatischer Abruf). Die Historie liegt im Backup-Format der Web-App. Einrichtung: `docs/MCP.md`.

**E1kv-Bericht:** In der Web-App „Bericht als PDF“ bzw. „Bericht als CSV“ beim Abschnitt „Für deine E1kv“; auf der Kommandozeile `--pdf <datei>` und `--csv <datei>`. Der Bericht nennt die Regelversion (`src/rules.ts`), die Dateien, die Einstellungen und je Buchung Kennzahl und Fundstelle (Datei, Zeile).

**Verkaufs-Simulator:** Position wählen, Stückzahl und Preis je Stück in EUR eingeben. Die App rechnet den Gewinn oder Verlust mit dem gleitenden Durchschnittspreis und zeigt die Steuer des Jahres bis heute ohne und mit dem Verkauf (alle Töpfe, Verlustausgleich und Quellensteuer inklusive) sowie das Soll vorher und nachher. Bei Trade Republic nach der Umstellung auf steuereinfach zeigt sie, dass der Verkauf endbesteuert wäre. Kurse ruft die App nicht ab; der Preis kommt vom Nutzer. Optionen und Futures simuliert sie noch nicht.

**Kauf-Check:** Guthaben und Orderbetrag eingeben. Liegt die Rücklage woanders, muss nur ihr noch fehlender Teil im Guthaben bleiben; liegt sie im Guthaben, das ganze Soll. Bis zum 31.12. zählt der Höchststand des Solls im laufenden Jahr.

**Einrichtung:** Beim ersten Besuch öffnet sich der Assistent (später über „Einrichtung“): Broker wählen, Anleitung mit Checkliste, Datei reinziehen mit Sofortprüfung (Umfang, Zeitraum, was fehlt, Fehler des Prüfassistenten), dann drei Fragen: Optionen/Futures (nur dann das sonstige Einkommen), Ort der Rücklage (freie Eingabe), Sicherheitspuffer; bei Trade Republic zusätzlich „steuereinfach seit“. Die Antworten stehen in den Einstellungen und im Backup.

**Erinnerungen** (`reminders`, nur für die eigenen gespeicherten Daten): Warnung bei Fehlbetrag in der Rücklage oder fehlendem Stand, Warnung, wenn der letzte Import mehr als 30 Tage zurückliegt, Frist der Steuererklärung für das Vorjahr ab 1. Jänner (in den letzten 30 Tagen als Warnung, mit Link zur [BMF-Quelle](https://www.bmf.gv.at/themen/steuern/fuer-unternehmen/einkommensteuer/einkommensteuererklaerungspflicht.html)) und im November und Dezember der Hinweis, dass Verluste nur im selben Kalenderjahr ausgleichen, mit dem Stand des Jahres. Push-Nachrichten kommen erst in Phase 4.

**Rücklage:** Der Nutzer trägt den aktuellen Marktwert seiner Rücklage mit Datum und Ort ein; es zählt der neueste Eintrag bis heute. Die App vergleicht ihn mit dem Soll aller Jahre, deren Steuer noch nicht als bezahlt markiert ist, und zeigt Fehlbetrag oder Überschuss. Was über dem Soll liegt, wird erst nach dem 31.12. frei (Testfall 6). Der Kriterien-Check prüft nur die Angaben des Nutzers (Anlageart, Meldefonds, Risikoklasse laut Basisinformationsblatt), warnt und blockiert nichts; er nennt kein Produkt. Einträge, Anlage und bezahlte Jahre liegen in der Historie und im Backup.

**Prüfassistent:** `checkBookings` prüft alle gespeicherten Buchungen aller Jahre mit festen Regeln (keine Sprach-KI) und meldet mit Schweregrad (Fehler, Warnung, Hinweis):
- Verkauf ohne ausreichenden Bestand (Kauf vermutlich vor dem Exportzeitraum)
- Übertrag größer als Bestand
- doppelte Buchungen: gleicher Trade mehrfach in den Daten (Warnung) und Duplikate aus mehreren Dateien (Hinweis)
- Lücken im Exportzeitraum: bei IBKR jeder Tag ohne Auszug (laut fromDate/toDate), bei Trade Republic mehr als 31 Tage zwischen der letzten Buchung einer Datei und der ersten der nächsten (der Export nennt keinen Zeitraum)
- Fremdwährung ohne EZB-Kurs (Kurse nicht geladen oder kein Kurs an dem Tag)
- unbekannte Buchungstypen, je Typ zusammengefasst
- Bestand nahe 0 durch Rundung (Rest höchstens ein Millionstel des größten Bestands bzw. 0,00000001 Stück)

Die Web-App zeigt die Hinweise über der Auswertung, der Bericht vor den Kennzahlen.

## Entwickeln

```bash
npm install
npm test          # alle Tests
npm run typecheck # TypeScript-Prüfung
npm run report -- data/private/<Export>.csv 2026   # Auswertung einer echten Datei
npm run report -- data/private/<Export>.csv 2026 --steuereinfach-seit JJJJ-MM-TT   # Konto mit KESt-Abzug durch Trade Republic
npm run report -- data/private/<Export>.csv 2026 --ezb-kurse <eurofxref-hist.csv>   # Dividenden in Fremdwährung
npm run report -- data/private/<Flex>.xml 2026 --ezb-kurse <eurofxref-hist.csv> [--ibkr-zinsen 861]   # IBKR
npm run report -- data/private/a.csv data/private/b.csv data/private/ib.xml 2026   # mehrere Dateien zusammenführen
npm run report -- data/private/<Export>.csv 2026 --pdf data/private/e1kv.pdf --csv data/private/e1kv.csv   # E1kv-Bericht
IBKR_FLEX_TOKEN=… npm run sync -- --query <Query-ID> --seit 2021-01-01   # IBKR automatisch abrufen → data/private/ibkr/
SNAPTRADE_CLIENT_ID=… SNAPTRADE_CONSUMER_KEY=… npm run sync -- --snaptrade   # SnapTrade Personal → data/private/snaptrade/
npm run mcp     # MCP-Add-on für Claude (stdio), Einrichtung in docs/MCP.md
npm run relay   # lokales Relay für den Abruf aus der Web-App (IBKR und SnapTrade, http://localhost:8787)
```

IBKR: Activity Flex Query im Format XML mit den Abschnitten Trades (Detailstufe „Executions“, Felder u. a. ISIN, Proceeds, Level of Detail), Cash Transactions und Open Positions, Datumsformat yyyyMMdd, Zeitraum so weit zurück wie möglich. Fehlt ein Abschnitt oder Feld, nennt die App es konkret.

EZB-Kursdatei: [EZB, Euro foreign exchange reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) → `eurofxref-hist.zip`, entpackt. Die Web-App ruft die Kurse selbst über die [EZB-Datenschnittstelle](https://data.ecb.europa.eu/help/api/data) ab.

Trade-Republic-Export: App → Profil → Kontoauszüge → Transaktionsexport, Zeitraum seit Kontoeröffnung.

## Annahmen, die ein Steuerberater bestätigen muss

- **Verlustausgleich mit Dividenden:** Die anrechenbare Quellensteuer wird auf die österreichische Steuer gedeckelt, die auf die nach dem Verlustausgleich verbleibenden Dividenden entfällt (`src/basket275.ts`).
- **Tarif ohne Absetzbeträge:** Die Mehrsteuer aus KZ 857 wird eher zu hoch geschätzt (`src/tariff.ts`). Die Tarifstufen sind je Jahr hinterlegt (2024, 2025, 2026 laut BMF); für ein Jahr ohne veröffentlichte Werte wird nicht mit einem anderen Jahr gerechnet.
- **Trade-Republic-Derivate sind verbrieft:** Optionsscheine, Faktor-Zertifikate und Turbos landen in KZ 995/896 mit 27,5 % (`src/import/tradeRepublic.ts`).
- **Zinsen auf dem Trade-Republic-Verrechnungskonto** gelten als Zinsen aus Geldeinlagen bei Kreditinstituten: KZ 861, 25 %.
- **Krypto-Auslieferung ins eigene Wallet** ist ein Übertrag ohne Gewinn. Verkäufe außerhalb von Trade Republic erfasst die App noch nicht.
- **Vorzeichen von KZ 892:** Intern als positiver Betrag geführt. Wie er in FinanzOnline einzutragen ist, entscheidet erst der Bericht.
- **Kauf und Verkauf mit identischem Zeitstempel:** Der Kauf wird zuerst verbucht, unabhängig von der Reihenfolge in der Datei (`src/yearReport.ts`). Bei bereits vorhandenem Bestand beeinflusst das den Durchschnittspreis; offene Frage in `docs/HANDOFF.md`.
- **Fehlender Bestand:** Übersteigt ein Verkauf oder Übertrag den bekannten Bestand (z. B. Kauf vor dem Exportzeitraum), wird er samt allen späteren Abgängen derselben Position als „nicht berechnet“ gemeldet und die Position nicht mehr angezeigt. Dasselbe gilt ab einer übersprungenen Wertpapierbuchung (z. B. Fremdwährung, unbekannte Kapitalmaßnahme, ungültige Zahl). Die Rücklage kann dann zu niedrig sein; die App weist darauf hin.
- **Fonds und ETFs:** Ausschüttungsgleiche Erträge (KZ 937) und die Pauschalbesteuerung von Nicht-Meldefonds rechnet die App noch nicht. Käufe und Verkäufe werden gerechnet, je Fonds erscheint ein Hinweis unter „Nicht berechnet“.
- **Spalte `tax` im Export:** Bei einem Konto ohne KESt-Abzug wird ein dort ausgewiesener Steuerbetrag auf Verkäufe und Zinsen nicht angerechnet, sondern als Hinweis gemeldet. Die Rücklage fällt dadurch eher zu hoch aus. Bei Dividenden gilt er als ausländische Quellensteuer (siehe unten).
- **Steuereinfach seit:** Trade Republic ist in Österreich seit 24.04.2025 steuereinfach, Bestandskunden erst nach Zustimmung in der App ([broker-test.at](https://www.broker-test.at/news/trade-republic-wann-und-wie-werden-bestandskundschaften-steuereinfach/)). Gibt der Nutzer den Tag der Umstellung an, gelten Verkäufe, Ausschüttungen und Zinsen ab diesem Tag als endbesteuert: Sie zählen weder für die E1kv noch für die Rücklage und werden mit der von Trade Republic einbehaltenen Steuer (Spalte `tax`) getrennt ausgewiesen. Der Bestand wird weiter über die ganze Historie geführt. Ohne Angabe gilt das Konto als nicht steuereinfach (`src/yearReport.ts`).
- **Dividenden aus dem Trade-Republic-Export:** Buchungstyp `CASH/DIVIDEND` mit Anlageklasse `STOCK`. `amount` ist der Bruttobetrag in EUR, `tax` (negativ) die einbehaltene Steuer, ein negativer `amount` ein Storno. Quelle: der Trade-Republic-CSV-Importer von [Portfolio Performance](https://github.com/portfolio-performance/portfolio/blob/96f6040818d5b5e8aeaca63e60e7e6857b4befa2/name.abuchen.portfolio/src/name/abuchen/portfolio/datatransfer/traderepublic/TradeRepublicCSVExtractor.java). Ein echtes Beispiel eines österreichischen Kontos ohne KESt-Abzug lag nicht vor.
- **Quellensteuer = Spalte `tax` bei Dividenden:** Bei einem nicht steuereinfachen Konto gilt der ganze Betrag als ausländische Quellensteuer. Anrechenbar höchstens bis zum DBA-Satz (`src/treaty.ts`) und nach dem Verlustausgleich gekürzt (Annahme oben).
- **Quellenstaat = Land der ISIN:** Bei Hinterlegungsscheinen (ADR) oder Gesellschaften mit Sitz in einem anderen Land stimmt das nicht. Für Länder ohne hinterlegten DBA-Satz (z. B. Irland, Japan, Vereinigtes Königreich) wird keine Quellensteuer angerechnet und ein Hinweis gezeigt. Die MLI-synthetisierten Abkommensfassungen sind nicht geprüft.
- **Storno einer Ausschüttung:** Kehrt ein Storno eine frühere Ausschüttung derselben ISIN genau um (Betrag und Steuer), heben sich beide auf. Ohne passendes Gegenstück wird das Storno als „nicht berechnet“ gemeldet. Liegt das Storno in einem anderen Jahr als die ursprüngliche Ausschüttung, kommt ein Hinweis: Die Neubuchung zählt im Jahr ihres Buchungsdatums.
- **Nicht berechnet:** Ausschüttungen von Fonds und ETFs (steuerpflichtig ist laut § 186 InvFG 2011 bei Meldefonds der von der OeKB veröffentlichte Anteil, bei Nicht-Meldefonds die ganze Ausschüttung), Dividenden in Fremdwährung ohne EZB-Kurs am Zuflusstag oder ohne Originalbetrag, Kapitalausschüttungen (`DIVIDEND_EQUIVALENT_PAYMENT`, möglicherweise Einlagenrückzahlung; danach auch Verkäufe dieser Position), inländische Dividenden (ISIN AT), Zinsen aus Wertpapieren und Dividenden mit Steuergutschrift.
- **Altbestand wird nicht erkannt:** Krypto, angeschafft vor dem 1.3.2021, und Wertpapiere, angeschafft vor dem 1.1.2011, sind nicht steuerverfangen bzw. anders zu behandeln. Die App rechnet alle Käufe als Neubestand. Für Trade-Republic-Konten ist das in der Regel ohne Bedeutung, für ältere Depots aber zu prüfen.
- **Fremdwährung, Grundlage:** EStR 2000 Rz 6201c (Fassung vom 21.04.2026, Findok): Einkünfte in Fremdwährung (zB Dividenden, Zinsen) werden mit dem EZB-Referenzkurs im Zuflusszeitpunkt bewertet, ebenso Kursgewinne ohne tatsächliche Umrechnung in Euro. Kommt es tatsächlich zu einer Konvertierung in Euro, zählt der dabei verwendete Kurs.
- **Trades in Fremdwährung bei Trade Republic:** Trade Republic führt nur ein EUR-Konto und rechnet sofort um. Das gilt als tatsächliche Konvertierung: Es zählt der Euro-Betrag aus dem Export, kein EZB-Kurs (Entscheidung Joshua, 20.11.2026).
- **Dividenden in Fremdwährung:** Bruttobetrag = Originalbetrag (`original_amount`) zum EZB-Referenzkurs am Zuflusstag (`date`). Trade Republic weist die einbehaltene Steuer nur in EUR aus; sie wird mit dem Kurs von Trade Republic (`fx_rate`) in die Originalwährung zurückgerechnet und dann zum EZB-Kurs umgerechnet. Annahme: Trade Republic rechnet Steuer und Bruttobetrag mit demselben Kurs um.
- **IBKR, Trades in Fremdwährung:** IBKR hält Fremdwährung ohne Umtausch. Kurswert (`proceeds`, ohne Kommission) und Spesen werden deshalb zum EZB-Referenzkurs am Handelstag umgerechnet (EStR 2000 Rz 6201c, Kursgewinn ohne tatsächliche Umrechnung). Ein Konto mit automatischem Umtausch erkennt die App nicht. Ohne EZB-Kurs am Handelstag wird der Trade samt späteren Verkäufen der Position nicht berechnet. Transaktionssteuern (`taxes`) zählen wie Spesen und sind nicht abziehbar.
- **IBKR, Dividenden und Quellensteuer:** Getrennte Buchungen werden je ISIN, Währung und Zahltag (`dateTime`) zusammengeführt. Korrekturen tragen dasselbe `dateTime` und ein späteres `reportDate`; sie zählen deshalb im Jahr der ursprünglichen Zahlung. Quellensteuer ohne Dividende am selben Zahltag wird gemeldet.
- **IBKR, Zinsen auf dem Konto** („Broker Interest Received“): Einstellung KZ 863 (27,5 %, Standard, Entscheidung Joshua 20.11.2026) oder KZ 861 (25 %), offene Frage an den Steuerberater. Sollzinsen, Gebühren und Ein-/Auszahlungen sind ohne Bedeutung für die KESt.
- **Nicht verbriefte Derivate (IBKR-Optionen, Futures):** Ohne freiwilligen KESt-Abzug gilt kein Sondersteuersatz (§ 27a Abs. 2 Z 7 EStG), also Tarif und KZ 857. Einstellung „Optionen/Futures“: Tarif (Standard, vorsichtig) oder 27,5 % in KZ 995/896, solange der Steuerberater nicht entschieden hat. Besteuert wird erst bei Verfall, Glattstellung oder Ausübung, nicht beim Zufluss der Prämie (EStR 2000 Rz 6176). Verfall: Stillhalter versteuert die Prämie, Inhaber hat einen Verlust in Höhe der Prämie. Glattstellung: Prämie gilt als Veräußerungserlös (§ 27a Abs. 3 Z 3 lit c EStG). Ausübung oder Zuteilung mit Lieferung: Prämie geht in Anschaffungskosten bzw. Veräußerungserlös der Aktien ein (Rz 6174a, 6176). Gleitender Durchschnittspreis je Kontrakt (§ 27a Abs. 4 Z 3); bei Short-Positionen analog die durchschnittliche Prämie (Annahme). Futures: Unterschied zwischen Eröffnungs- und Schließungswert laut IBKR (Differenzausgleich, Annahme).
- **Erkennung von Verfall und Zuteilung (IBKR):** Codes laut [IBKR](https://ibkrguides.com/reportingreference/reportguide/codes_flex.htm): A, Ex, AEx, MEx = Zuteilung oder Ausübung, Ep = Verfall, GEA = nicht unterscheidbar (nicht berechnet). Zusätzlich muss am selben Tag eine passende Aktienbuchung stehen (Basiswert, Stückzahl = Kontrakte × Multiplikator, Kurs = Ausübungspreis); fehlt sie trotz Code A/Ex, wird nichts geschätzt. Ohne Code gilt eine Schließung zum Preis 0 nur am oder nach dem Verfallstag als Verfall.
- **Spesen bei Optionen und Futures:** Beim Tarif mindern Kommissionen das Ergebnis (der Ausschluss von Anschaffungsnebenkosten in § 27a Abs. 4 Z 2 gilt nur für Einkünfte mit Sondersteuersatz; Annahme, offene Frage), bei 27,5 % nicht. Bei Ausübung oder Zuteilung wird nur die Prämie ohne Spesen übertragen.
- **KZ 857 und Rücklage:** Mehrsteuer = ESt(sonstiges Einkommen + KZ 857) − ESt(sonstiges Einkommen) mit dem Tarif des Jahres laut [BMF](https://www.bmf.gv.at/themen/steuern/arbeitnehmerveranlagung/steuertarif-steuerabsetzbetraege/steuertarif-steuerabsetzbetraege.html) (hinterlegt 2024 bis 2026; andere Jahre „nicht berechnet“). Das sonstige Einkommen ist eine Schätzung des Nutzers (zu versteuerndes Jahreseinkommen ohne Kapitalerträge) und wird nur abgefragt, wenn Optionen oder Futures vorkommen; ohne Angabe wird die Mehrsteuer nicht berechnet und ein Hinweis erscheint. Absetzbeträge bleiben unberücksichtigt, die Mehrsteuer fällt eher zu hoch aus. Ein negativer Saldo bleibt in KZ 857 und gleicht keine Einkünfte im 27,5 %-Topf aus (EStR 2000 Rz 6234, Annahme).
- **IBKR, nicht berechnet:** CFDs (eigene Regeln, EStR 2000 Rz 6218d ff.), Devisentausch (Fremdwährungsgewinne laut EStR 2000 Rz 6201 f.), Optionsscheine und strukturierte Produkte (Anlageklassen WAR, IOPT; danach auch Verkäufe dieser Position), Ersatzzahlungen für Dividenden (Wertpapierleihe), Anleihezinsen und Stückzinsen.
- **IBKR, Bestandsabgleich:** Weicht der Bestand laut Open Positions vom berechneten ab (z. B. Kauf vor dem Zeitraum der Flex Query), kommt ein Hinweis.
- **Freigabe der Rücklage erst nach dem 31.12.:** Im laufenden Jahr gilt für die Freigabe der höchste Soll-Wert, den das Jahr an einem Buchungstag bis heute erreicht hat, weil sich die Steuer bis Jahresende noch ändern kann (PRODUKTPLAN, Testfall 6). Ab dem 1.1. zählt das endgültige Soll des abgelaufenen Jahres, bis der Nutzer die Steuer als bezahlt markiert. Abgeschlossene Jahre zählen zum Soll, bis sie als bezahlt markiert sind; eine Vorauszahlung oder ein Bescheid wird nicht erfasst (`src/ledger.ts`, `src/sollTimeline.ts`).
- **Ist = Marktwert laut Nutzer:** Die App fragt keinen Kontostand ab und rechnet keine Erträge der Rücklage hoch. Steuer auf Erträge der Rücklage selbst (z. B. Zinsen) ist nur im Soll enthalten, wenn diese Erträge in einem importierten Export stehen.
- **Soll und Ist auf Cent:** Für den Vergleich mit dem Ist rundet die App das Soll und den Höchststand jedes Jahres auf Cent (`src/ledger.ts`). So gehen Soll, Überschuss, freigegebener und gesperrter Betrag in der Anzeige auf den Cent auf.
- **Offene Positionen** gelten am Ende des gewählten Jahres (bei einem vergangenen Jahr also am 31.12. dieses Jahres), Optionen und Futures ebenso.
- **Kriterien-Check:** Warnung ab Risikoklasse 3 laut Basisinformationsblatt (Entscheidung Joshua, 20.11.2026), bei Aktien-ETFs und Anleihen-ETFs mit langer Laufzeit, bei Nicht-Meldefonds und bei Fonds ohne bekannten Meldefonds-Status. Die Texte beschreiben nur Kriterien laut PRODUKTPLAN („Angelegte Rücklage: Regeln“) und empfehlen keine Anlage.
- **Frist der Steuererklärung:** Papier bis 30. April, FinanzOnline bis 30. Juni des Folgejahres (§ 134 Abs 1 BAO, laut BMF, geprüft am 20.11.2026). Fällt das Fristende auf ein Wochenende, endet die Frist erst am nächsten Werktag (§ 108 Abs 3 BAO); die App nennt bewusst das frühere, gesetzliche Datum. Längere Fristen mit steuerlicher Vertretung und Fristverlängerungen kennt die App nicht. Der Hinweis erscheint, wenn das Vorjahr Beträge für die E1kv hat, und endet, sobald die Steuer für das Jahr als bezahlt markiert ist. Ob überhaupt eine Erklärungspflicht besteht, prüft die App nicht.
- **Verlustausgleich im November/Dezember:** Der Hinweis nennt nur die Regel und den Stand des Jahres im 27,5 %-Topf (Überschüsse, Verluste, nicht ausgeglichener Verlust). Er empfiehlt keinen Verkauf. KZ 857 (Tarif) ist nicht enthalten.
- **Letzter Import:** gemessen am Tag, an dem die Datei in der App gespeichert wurde, nicht am letzten Buchungstag im Export.
- **DEGIRO, Format:** DEGIRO dokumentiert die CSV-Formate nicht. Das Layout ist über Open-Source-Parser belegt ([libdegiro](https://github.com/nyg/libdegiro) für die Kontoübersicht in fünf Sprachen, [degiro-portfolio](https://github.com/wirrike/degiro-portfolio) für die englischen Transaktionen). Die App erkennt beide Dateien am Spaltenlayout (17 bzw. 12 Spalten, zwei Spalten ohne Namen) und ordnet nach Spaltenposition zu, auch bei Kopfzeilen in anderer Sprache. Eine echte deutsche Transaktionsdatei lag nicht vor. Zahlen: Kommen Komma und Punkt vor, ist das letzte davon das Dezimalzeichen; ein einzelnes Trennzeichen gilt als Dezimalzeichen.
- **Trade Republic, Format:** Exporte gibt es mit Komma und mit Semikolon als Trennzeichen sowie mit der Spalte `value_date` oder `mcc_code` (Beispiele in den Testdateien von Portfolio Performance). Die App liest alle; Beträge mit Dezimalkomma deuten auf eine mit Excel gespeicherte Datei und werden abgelehnt. Reine Geldbewegungen (Eingang, Auszahlung, Geschenk) sind ohne Bedeutung; Sonderfälle wie Saveback, Fälligkeit von Anleihen, Split oder Vorabpauschale werden gemeldet.
- **DEGIRO, Kapitalmaßnahmen und Pence:** Buchungen ohne Kurswert in den Transaktionen (Umbenennung, ISIN-Änderung, Split) werden gemeldet und nie als Kauf oder Verkauf zu 0 € gerechnet; spätere Verkäufe der Position werden dann nicht gerechnet. Kurse in Pence (GBX) rechnet die App in GBP um (100 GBX = 1 GBP). Währungswechsel in der Kontoübersicht sind in allen Sprachen ohne Bedeutung.
- **DEGIRO, Fremdwährung:** Mit AutoFX (Gebühr in der Spalte „AutoFX Fee“) tauscht DEGIRO beim Handel tatsächlich in EUR; dann zählt der EUR-Betrag aus dem Export (Rz 6201c, tatsächliche Konvertierung). Ohne AutoFX-Gebühr bleibt das Geld in Fremdwährung, dann rechnet die App zum EZB-Kurs am Handelstag wie bei IBKR. Annahme, offene Frage.
- **DEGIRO, Kontoübersicht:** Dividende und Dividendensteuer werden je ISIN, Wertstellungstag und Währung zusammengeführt; Zufluss ist der Wertstellungstag. Fondsausschüttung und Kapitalrückzahlung werden wie bei Trade Republic nicht berechnet. Guthabenzinsen der flatexDEGIRO Bank zählen wie Zinsen aus Geldeinlagen (KZ 861, Annahme), Sollzinsen sind ohne Bedeutung. Käufe und Verkäufe kommen nur aus der Datei „Transaktionen“. Unbekannte Buchungen zu einem Wertpapier (z. B. Split) werden gemeldet, spätere Verkäufe dieser Position nicht gerechnet. Optionen und Futures (ohne ISIN) rechnet die App bei DEGIRO noch nicht. Ob ein Wertpapier ein Fonds/ETF ist, steht in den Transaktionen nicht.
- **SnapTrade:** Kurswert = Stück × Kurs laut SnapTrade, Spesen getrennt; Beträge in EUR zählen wie geliefert (auch nach automatischem Umtausch des Brokers), Fremdwährung zum EZB-Kurs. Dividende = Bruttobetrag, Quellensteuer als Buchung TAX am selben Tag (Annahme). Ohne ISIN in der Beschreibung ist die Kennung die FIGI-Klasse; Dividenden ohne ISIN werden nicht berechnet (Quellenstaat unbekannt). Die Qualität hängt davon ab, was der jeweilige Broker an SnapTrade liefert; vor der Abgabe mit dem Export des Brokers abgleichen. Guthabenzinsen zählen wie IBKR-Zinsen (Einstellung „Broker-Zinsen“, Standard KZ 863), nur bei flatexDEGIRO als Zinsen aus Geldeinlagen (KZ 861); offene Frage in `docs/HANDOFF.md`.
- **Tag ohne EZB-Kurs** (Wochenende, Feiertag): Eine offizielle Regel dafür ist nicht bekannt (EStR 2000 Rz 6201c nennt nur den Zuflusszeitpunkt). Die Dividende wird als „nicht berechnet“ gemeldet, es wird kein Kurs vom Vortag genommen.

## Daten

Echte Broker-Exporte gehören nach `data/private/` und werden **nie** committet (siehe `.gitignore`).

**Lokale Historie (Web-App):** Importierte Dateien und Einstellungen (steuereinfach seit, Kennzahl für Broker-Zinsen, Puffer) werden nur im Browser gespeichert (IndexedDB), kein Konto, kein Server. Gespeichert werden die Originaldateien; bei jeder Auswertung werden die Zeilen aller Dateien je Broker zusammengeführt, Duplikate über die Transaktions-ID erkannt (Trade Republic `transaction_id`, IBKR `transactionID` samt Detailstufe; ohne ID über den vollständigen Zeileninhalt) und dann gemeinsam ausgewertet. So werden Stornos und Korrekturen auch über Dateigrenzen verrechnet. Bei IBKR liefert der Auszug mit dem spätesten Enddatum je Konto den Bestandsabgleich. Dieselbe Datei wird nicht zweimal gespeichert. Das Backup (JSON) enthält Dateien und Einstellungen; beim Wiederherstellen werden die Dateien ergänzt, nicht ersetzt, und erneut geprüft. Hinweise nennen bei mehreren Dateien den Dateinamen.
