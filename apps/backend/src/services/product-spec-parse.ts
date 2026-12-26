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
  unitToken?: string;
};

const MM_RE = /\b(\d+(?:\.\d+)?)\s*(?:mm|millimetre|millimeter)\b/i;
const THICK_RE =
  /\b(?:thickness|thick|t)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*mm\b|(\d+(?:\.\d+)?)\s*mm\s*thick\b/i;
const SCHEDULE_RE = /\bsch(?:edule)?\s*[-.]?\s*(\d{2,3})\b/i;
const GRADE_RE = /\b(?:grade|gr)\s*[-.]?\s*([a-z0-9]+)\b/i;
const M_CODE_RE = /\b(M\d{9,10})\b/i;

export function parseProductSpecs(text: string): ProductSpecSnapshot {
  const raw = text.trim();
  if (!raw) return {};
  const out: ProductSpecSnapshot = {};
  const diameter = raw.match(MM_RE);
  if (diameter) out.diameterMm = Number(diameter[1]);
  const thick = raw.match(THICK_RE);
  if (thick) out.thicknessMm = Number(thick[1] ?? thick[2]);
  const sched = raw.match(SCHEDULE_RE);
  if (sched) out.schedule = sched[1]!.toUpperCase();
  const grade = raw.match(GRADE_RE);
  if (grade) out.grade = grade[1]!.toUpperCase();
  const mCode = raw.match(M_CODE_RE);
  if (mCode) out.unitToken = mCode[1]!.toUpperCase();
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

/** True when both specs have the same attribute class but incompatible values. */
export function productSpecsPairConflict(
  left: ProductSpecSnapshot,
  right: ProductSpecSnapshot,
): boolean {
  if (specNumConflict(left.diameterMm, right.diameterMm)) return true;
  if (specNumConflict(left.thicknessMm, right.thicknessMm)) return true;
  if (specNumConflict(left.lengthMm, right.lengthMm)) return true;
  if (specStrConflict(left.schedule, right.schedule)) return true;
  if (specStrConflict(left.grade, right.grade)) return true;
  if (specStrConflict(left.unitToken, right.unitToken)) return true;
  return false;
}

function coerceStoredSpec(stored?: ProductSpecSnapshot | null): ProductSpecSnapshot | null {
  if (!stored || typeof stored !== 'object') return null;
  return stored;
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
  const storedSpec = coerceStoredSpec(stored);

  if (productSpecsPairConflict(lineSpec, catalogSpec)) return true;
  if (storedSpec) {
    if (productSpecsPairConflict(lineSpec, storedSpec)) return true;
    if (productSpecsPairConflict(storedSpec, catalogSpec)) return true;
  }
  return false;
}