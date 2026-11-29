// Erzeugt große erfundene Testdatensätze (Schritt 5.3) und prüft die App daran.
//
//   npm run datasets                                    S, M und L, sauber und realistisch, Seed 1
//   npm run datasets -- --groesse XL --variante clean   ein sehr großer Datensatz (mehrere hundert MB)
//   npm run datasets -- --groesse M --seed 7 --broker tr,ibkr --pruefen
//   npm run datasets -- --nur-pruefen data/synthetic/M-clean-s1
//
// Ausgabe je Datensatz in data/synthetic/<Größe>-<Variante>-s<Seed>/ (nicht im Git):
//   manifest.json  Beschreibung, Zählungen, Dateien mit SHA-256
//   events.jsonl   kanonische Ereignisse, eine JSON-Zeile je Buchung (src/synth/model.ts)
//   expected.json  Soll-Ergebnis je Jahr und offene Positionen (src/synth/oracle.ts)
//   universe.json  Wertpapiere
//   ezb-kurse.csv  EZB-Referenzkurse im Format eurofxref-hist.csv
//   tr/ ibkr/ degiro/ snaptrade/   Brokerdateien im echten Format
// Alle Daten sind erfunden; echte Broker-Daten gehören nach data/private/ und nie hierher.
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ALL_BROKERS, buildDataset, manifestOf, SIZES, type Dataset, type Size } from "../src/synth/dataset.js";
import type { Expected, SynthBroker, SynthEvent } from "../src/synth/model.js";
import { specialCoverage, verifyDataset } from "../src/synth/verify.js";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string, fallback: string) => {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const v = args[i + 1];
  if (v === undefined || v.startsWith("--")) throw new Error(`Bei ${name} fehlt der Wert.`);
  return v;
};

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const out = resolve(value("--ausgabe", "data/synthetic"));
if (/[\\/]data[\\/]private([\\/]|$)/.test(out)) fail("Testdaten dürfen nicht nach data/private/ geschrieben werden (dort liegen echte Broker-Daten).");

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function write(ds: Dataset): string {
  const dir = join(out, ds.name);
  // Nur einen früher erzeugten Datensatz ersetzen, nie einen fremden Ordner
  if (existsSync(dir)) {
    const manifest = join(dir, "manifest.json");
    if (!existsSync(manifest) || !readFileSync(manifest, "utf8").includes('"format": "kest-synth"')) fail(`${dir} existiert und ist kein erzeugter Datensatz. Bitte einen anderen Ordner wählen (--ausgabe).`);
    rmSync(dir, { recursive: true });
  }
  mkdirSync(dir, { recursive: true });
  const info: Array<{ name: string; rows: number; bytes: number; sha256: string }> = [];
  for (const f of ds.files) {
    const path = join(dir, f.name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, f.text, "utf8");
    info.push({ name: f.name, rows: f.rows, bytes: Buffer.byteLength(f.text), sha256: sha(f.text) });
  }
  // Ereignisse zeilenweise schreiben (große Datensätze passen nicht in eine Zeichenkette)
  const fd = openSync(join(dir, "events.jsonl"), "w");
  let chunk: string[] = [];
  for (const e of ds.events) {
    chunk.push(JSON.stringify(e));
    if (chunk.length === 5000) {
      writeSync(fd, chunk.join("\n") + "\n");
      chunk = [];
    }
  }
  if (chunk.length) writeSync(fd, chunk.join("\n") + "\n");
  closeSync(fd);
  writeFileSync(join(dir, "expected.json"), JSON.stringify(ds.expected, null, 2) + "\n");
  writeFileSync(join(dir, "universe.json"), JSON.stringify(ds.universe, null, 2) + "\n");
  writeFileSync(join(dir, "ezb-kurse.csv"), ds.ratesCsv);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifestOf(ds, info), null, 2) + "\n");
  console.log(`${ds.name}: ${ds.events.length} Ereignisse, ${ds.files.length} Brokerdateien, ${mb(info.reduce((s, f) => s + f.bytes, 0))} → ${dir}`);
  return dir;
}

/** Liest einen geschriebenen Datensatz und lässt die App ihn rechnen */
function check(dir: string): boolean {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as { name: string; exact: boolean; files: Array<{ name: string; role: string }> };
  const files = manifest.files.filter((f) => f.role === "Brokerdatei").map((f) => ({ name: f.name, text: readFileSync(join(dir, f.name), "utf8") }));
  const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8")) as Expected;
  const events = readFileSync(join(dir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as SynthEvent);
  const v = verifyDataset(files, readFileSync(join(dir, "ezb-kurse.csv"), "utf8"), expected);
  const timing = `Import ${Math.round(v.ms.import)} ms, Jahresauswertung ${Math.round(v.ms.compute)} ms für ${Object.keys(expected.years).length} Jahre`;
  if (manifest.exact) {
    const ok = v.deviations.length === 0 && v.unexpectedNotes.length === 0;
    console.log(`  Prüfung ${manifest.name}: ${ok ? "stimmt exakt" : `${v.deviations.length} Abweichungen, ${v.unexpectedNotes.length} unerwartete Hinweise`} (${timing})`);
    for (const d of v.deviations.slice(0, 10)) console.log(`    ${d.where} ${d.field}: Soll ${d.expected}, App ${d.actual}`);
    for (const n of v.unexpectedNotes.slice(0, 10)) console.log(`    Hinweis ${n.file ?? ""}:${n.line} ${n.type}: ${n.reason}`);
    return ok;
  }
  const coverage = specialCoverage(events, v.allNotes);
  const missing = coverage.filter((c) => c.notes < c.events);
  console.log(`  Prüfung ${manifest.name}: ${expected.specials} Sonderfälle, ${v.unexpectedNotes.length} Hinweise der App (${timing})`);
  for (const c of coverage) console.log(`    ${c.kind}: ${c.events} Fälle, ${c.notes} Hinweise${c.notes < c.events ? "  ← fehlt" : ""}`);
  return missing.length === 0;
}

function writeIndex() {
  if (!existsSync(out)) return;
  const sets = readdirSync(out, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(out, d.name, "manifest.json")))
    .map((d) => {
      const m = JSON.parse(readFileSync(join(out, d.name, "manifest.json"), "utf8")) as { name: string; size: string; variant: string; seed: number; period: unknown; counts: unknown; exact: boolean };
      return { name: m.name, size: m.size, variant: m.variant, seed: m.seed, exact: m.exact, period: m.period, counts: m.counts };
    });
  writeFileSync(join(out, "index.json"), JSON.stringify({ format: "kest-synth-index", datasets: sets }, null, 2) + "\n");
}

if (flag("--nur-pruefen")) {
  const dir = resolve(value("--nur-pruefen", ""));
  process.exit(check(dir) ? 0 : 1);
}

const sizes = value("--groesse", "S,M,L").split(",").map((s) => s.trim().toUpperCase());
for (const s of sizes) if (!(s in SIZES)) fail(`Unbekannte Größe „${s}“. Erlaubt: ${Object.keys(SIZES).join(", ")}.`);
const variantArg = value("--variante", "beide");
if (!["clean", "realistic", "beide"].includes(variantArg)) fail(`Unbekannte Variante „${variantArg}“. Erlaubt: clean, realistic, beide.`);
const variants: Array<"clean" | "realistic"> = variantArg === "beide" ? ["clean", "realistic"] : [variantArg as "clean" | "realistic"];
const seed = Number(value("--seed", "1"));
if (!Number.isInteger(seed) || seed < 0) fail("--seed muss eine ganze Zahl ab 0 sein.");
const brokers = value("--broker", ALL_BROKERS.join(",")).split(",").map((b) => b.trim()) as SynthBroker[];
for (const b of brokers) if (!ALL_BROKERS.includes(b)) fail(`Unbekannter Broker „${b}“. Erlaubt: ${ALL_BROKERS.join(", ")}.`);

let allOk = true;
for (const size of sizes as Size[]) {
  for (const variant of variants) {
    const t = performance.now();
    const ds = buildDataset({ size, seed, variant, brokers });
    const dir = write(ds);
    console.log(`  erzeugt in ${Math.round(performance.now() - t)} ms`);
    if (flag("--pruefen")) allOk = check(dir) && allOk;
  }
}
writeIndex();
if (!allOk) process.exit(1);
