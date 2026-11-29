/**
 * Minimaler CSV-Leser nach RFC 4180: Komma (oder angegebenes Trennzeichen) als Trenner, Felder in Anführungszeichen, "" als Escape.
 * Ein UTF-8-BOM am Dateianfang wird entfernt (Node liest ihn sonst als Teil des ersten Spaltennamens).
 */
export function parseCsv(text: string): Array<Record<string, string>> {
  return parseCsvTable(text).rows;
}

/**
 * Wie `parseCsv`, liefert aber auch die Kopfzeile (leer, wenn die Datei leer ist).
 * `checkHeader` läuft vor der Prüfung der Spaltenzahl, damit eine falsche Datei eine passende Meldung bekommt.
 */
export function parseCsvTable(
  text: string,
  checkHeader?: (header: string[]) => void,
  delimiter = ",",
): { header: string[]; rows: Array<Record<string, string>> } {
  const rows = parseRows(text.startsWith("\uFEFF") ? text.slice(1) : text, delimiter);
  const [header, ...body] = rows;
  checkHeader?.(header ?? []);
  if (!header) return { header: [], rows: [] };
  return {
    header,
    rows: body.map((cells, i) => {
      if (cells.length !== header.length) {
        throw new Error(`CSV Zeile ${i + 2}: ${cells.length} statt ${header.length} Spalten`);
      }
      return Object.fromEntries(header.map((name, j) => [name, cells[j] ?? ""]));
    }),
  };
}

/** Alle Zeilen als Zellenlisten, ohne Zuordnung zu Spaltennamen (für Kopfzeilen mit leeren oder doppelten Namen). */
export function parseCsvRows(text: string): string[][] {
  return parseRows(text.startsWith("\uFEFF") ? text.slice(1) : text);
}

/** Trennzeichen aus der Kopfzeile: Semikolon, wenn sie Semikolons, aber keine Kommas enthält; sonst Komma. */
export function detectDelimiter(text: string): "," | ";" {
  const first = (text.startsWith("\uFEFF") ? text.slice(1) : text).split(/\r?\n/, 1)[0] ?? "";
  return first.includes(";") && !first.includes(",") ? ";" : ",";
}

function parseRows(text: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === "")) rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) endField();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") field += ch;
    i++;
  }
  if (field !== "" || row.length > 0) endRow();
  return rows;
}
