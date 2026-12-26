/**
 * Lightweight specification tokens from free-text product descriptions.
 * Used to block unsafe alias / fuzzy matches when dimensions differ.
 */

export type ProductSpecSnapshot = {
  diameterMm?: number;
  thicknessMm?: number;
  lengthMm?: number;
  schedule?: string;
  grade?: string;
  /**
   * Sree Vijaya / master catalogue M-code (e.g. M003606005).
   * @deprecated Stored rows may use `unitToken`; readers accept both.
   */
  unitToken?: string;
  /** Same as legacy `unitToken` — explicit name for catalogue M-code identifier. */
  mCode?: string;
};

const THICK_RE =
  /\b(?:thickness|thick|t)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*mm\b|(\d+(?:\.\d+)?)\s*mm\s*thick\b/i;
/** Length in metres only (not millimetres). */
const LENGTH_M_RE = /\b(\d+(?:\.\d+)?)\s*(?:m|metre|meter)(?![a-z])/i;
const SCHEDULE_RE = /\bsch(?:edule)?\s*[-.]?\s*(\d{2,3})\b/i;
const GRADE_RE = /\b(?:grade|gr)\s*[-.]?\s*([a-z0-9]+)\b/i;
const M_CODE_RE = /\b(M\d{9,10})\b/i;
const DIA_EXPLICIT_RE = /\b(?:dia|od|nb|size)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*mm\b/i;
const ANY_MM_RE = /\b(\d+(?:\.\d+)?)\s*mm\b/gi;

export function parseProductSpecs(text: string): ProductSpecSnapshot {
  const raw = text.trim();
  if (!raw) return {};
  const out: ProductSpecSnapshot = {};

  const thick = raw.match(THICK_RE);
  if (thick) out.thicknessMm = Number(thick[1] ?? thick[2]);

  const lengthM = raw.match(LENGTH_M_RE);
  if (lengthM) out.lengthMm = Number(lengthM[1]) * 1000;

  const diaExplicit = raw.match(DIA_EXPLICIT_RE);
  if (diaExplicit) {
    out.diameterMm = Number(diaExplicit[1]);
  } else {
    for (const m of raw.matchAll(ANY_MM_RE)) {
      const v = Number(m[1]);
      if (out.thicknessMm != null && Math.abs(v - out.thicknessMm) <= 0.25) continue;
      out.diameterMm = v;
      break;
    }
  }

  const sched = raw.match(SCHEDULE_RE);
  if (sched) out.schedule = sched[1]!.toUpperCase();
  const grade = raw.match(GRADE_RE);
  if (grade) out.grade = grade[1]!.toUpperCase();
  const mCode = raw.match(M_CODE_RE);
  if (mCode) {
    const code = mCode[1]!.toUpperCase();
    out.mCode = code;
    out.unitToken = code;
  }
  return out;
}

function specNumConflict(a?: number, b?: number): boolean {
  if (a == null || b == null) return false;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) > 0.25;
}

function specStrConflict(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a !== b;
}

export function normalizeStoredSpec(raw?: ProductSpecSnapshot | null): ProductSpecSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const mCode = raw.mCode ?? raw.unitToken;
  return { ...raw, ...(mCode ? { mCode, unitToken: mCode } : {}) };
}

/** True when both specs have the same attribute class but incompatible values. */
export function productSpecsPairConflict(
  left: ProductSpecSnapshot,
  right: ProductSpecSnapshot,
): boolean {
  const l = normalizeStoredSpec(left)!;
  const r = normalizeStoredSpec(right)!;
  if (specNumConflict(l.diameterMm, r.diameterMm)) return true;
  if (specNumConflict(l.thicknessMm, r.thicknessMm)) return true;
  if (specNumConflict(l.lengthMm, r.lengthMm)) return true;
  if (specStrConflict(l.schedule, r.schedule)) return true;
  if (specStrConflict(l.grade, r.grade)) return true;
  if (specStrConflict(l.mCode ?? l.unitToken, r.mCode ?? r.unitToken)) return true;
  return false;
}

/**
 * Conflict when independent parses of PO text, stored alias snapshot, and catalogue name
 * disagree on any attribute present on both sides. Missing values never prove compatibility.
 */
export function productSpecsConflict(
  lineText: string,
  catalogName: string,
  stored?: ProductSpecSnapshot | null,
): boolean {
  const lineSpec = parseProductSpecs(lineText);
  const catalogSpec = parseProductSpecs(catalogName);
  const storedSpec = normalizeStoredSpec(stored);

  if (productSpecsPairConflict(lineSpec, catalogSpec)) return true;
  if (storedSpec) {
    if (productSpecsPairConflict(lineSpec, storedSpec)) return true;
    if (productSpecsPairConflict(storedSpec, catalogSpec)) return true;
  }
  return false;
}