/**
 * Zufall mit Seed (sfc32 nach Chris Doty-Humphrey, Public Domain): derselbe Seed ergibt immer dieselben Daten.
 * Dazu Kalender (Werktage, an denen die EZB Kurse veröffentlicht) und gültige ISIN-Prüfziffern.
 */

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    this.a = 0x9e3779b9;
    this.b = 0x243f6a88;
    this.c = 0xb7e15162;
    this.d = seed >>> 0;
    for (let i = 0; i < 15; i++) this.next();
  }

  /** gleichverteilt in [0, 1) */
  next(): number {
    this.a >>>= 0;
    this.b >>>= 0;
    this.c >>>= 0;
    this.d >>>= 0;
    let t = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    t = (t + this.d) | 0;
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }

  /** Standardnormalverteilt (Box-Muller) */
  normal(): number {
    const u = Math.max(this.next(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.next());
  }

  /** Hex-Zeichenfolge, z. B. für Transaktions-IDs */
  hex(length: number): string {
    let s = "";
    while (s.length < length) s += Math.floor(this.next() * 16).toString(16);
    return s;
  }

  uuid(): string {
    const h = this.hex(32);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }
}

const DAY = 86_400_000;
export const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const msOf = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
export const addDays = (iso: string, days: number) => isoOf(msOf(iso) + days * DAY);

/** Feste Feiertage, an denen die EZB keine Referenzkurse veröffentlicht (TARGET-Feiertage ohne Ostern). */
const FIXED_HOLIDAYS = new Set(["01-01", "05-01", "12-25", "12-26"]);

/** Ostersonntag (Gauß/Meeus) */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Werktag mit EZB-Referenzkurs (ohne Wochenende und TARGET-Feiertage: Neujahr, Karfreitag, Ostermontag, 1. Mai, Weihnachten) */
export function isEcbDay(iso: string): boolean {
  const wd = new Date(msOf(iso)).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  if (FIXED_HOLIDAYS.has(iso.slice(5))) return false;
  const e = easter(Number(iso.slice(0, 4)));
  return iso !== addDays(e, -2) && iso !== addDays(e, 1);
}

/** nächster EZB-Tag ab `iso` (einschließlich) */
export function nextEcbDay(iso: string): string {
  let d = iso;
  while (!isEcbDay(d)) d = addDays(d, 1);
  return d;
}

/** Prüfziffer einer ISIN (ISO 6166: Buchstaben zu Zahlen, dann Luhn) */
export function isinCheckDigit(body11: string): string {
  const digits = body11
    .toUpperCase()
    .split("")
    .map((ch) => (/[0-9]/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)))
    .join("");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return String((10 - (sum % 10)) % 10);
}

export const makeIsin = (country: string, nine: string) => `${country}${nine}${isinCheckDigit(`${country}${nine}`)}`;
