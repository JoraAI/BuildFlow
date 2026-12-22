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

/** True when both sides have the same attribute class but incompatible values. */
export function productSpecsConflict(
  lineText: string,
  catalogName: string,
  stored?: ProductSpecSnapshot | null,
): boolean {
  const lineSpec = stored ?? parseProductSpecs(lineText);
  const catalogSpec = parseProductSpecs(catalogName);
  if (specNumConflict(lineSpec.diameterMm, catalogSpec.diameterMm)) return true;
  if (specNumConflict(lineSpec.thicknessMm, catalogSpec.thicknessMm)) return true;
  if (
    lineSpec.schedule &&
    catalogSpec.schedule &&
    lineSpec.schedule !== catalogSpec.schedule
  ) {
    return true;
  }
  if (lineSpec.grade && catalogSpec.grade && lineSpec.grade !== catalogSpec.grade) {
    return true;
  }
  return false;
}