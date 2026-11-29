import type { Market } from "../market.js";
import type { Security } from "../model.js";

/** Was ein Renderer braucht: Wertpapiere und Markt (für Kurse in Bestandsmeldungen und Umrechnungskurse) */
export interface RenderContext {
  securities: Map<string, Security>;
  market: Market;
}

export interface RenderedFile {
  /** Pfad relativ zum Ordner des Datensatzes */
  name: string;
  text: string;
  /** Anzahl Buchungszeilen bzw. Elemente */
  rows: number;
}

/** FNV-1a, 32 Bit: feste Hex-Kennungen aus einem Text (Transaktions-IDs), ohne Zufall */
export function hashHex(text: string, length: number): string {
  let out = "";
  let salt = 0;
  while (out.length < length) {
    let h = 0x811c9dc5 ^ salt++;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    out += (h >>> 0).toString(16).padStart(8, "0");
  }
  return out.slice(0, length);
}

export function uuidOf(text: string): string {
  const h = hashHex(text, 32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Zahl aus einem Dezimaltext, Ziffern nach dem Punkt auf `places` ergänzt (nicht gerundet, nur für exakte Werte) */
export function fixed(value: string, places: number): string {
  const neg = value.startsWith("-");
  const v = neg ? value.slice(1) : value;
  const [int = "0", frac = ""] = v.split(".");
  if (frac.length > places) throw new Error(`${value} hat mehr als ${places} Nachkommastellen`);
  const body = places === 0 ? int : `${int}.${frac.padEnd(places, "0")}`;
  return neg && /[1-9]/.test(body) ? `-${body}` : body;
}

export const negate = (value: string) => (value.startsWith("-") ? value.slice(1) : value === "0" || /^0(\.0+)?$/.test(value) ? value : `-${value}`);

/** CSV-Zelle: in Anführungszeichen, wenn nötig (oder immer) */
export function cell(value: string, delimiter: string, always = false): string {
  if (always || value.includes(delimiter) || /["\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** JJJJ-MM-TT → JJJJMMTT */
export const compact = (iso: string) => iso.replace(/-/g, "");
/** JJJJ-MM-TT → TT-MM-JJJJ */
export const dmy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
