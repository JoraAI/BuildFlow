/**
 * Merge checkout lines that share the same SKU + transaction unit (multi-unit
 * carts may still send duplicate rows for the same unit, e.g. barcode adds).
 */
export type CounterSaleLine = {
  resourceId: string;
  quantity: number;
  unit?: string;
  unitPrice?: number;
  batchCode?: string;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function mergeCounterSaleLines<T extends CounterSaleLine>(
  lines: T[],
  resolveBaseUnit: (resourceId: string) => string,
  resolveName?: (resourceId: string) => string,
): T[] {
  const byKey = new Map<string, T>();

  for (const line of lines) {
    const baseUnit = resolveBaseUnit(line.resourceId);
    const displayUnit = line.unit?.trim() || baseUnit;
    const key = `${line.resourceId}:${displayUnit.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...line, unit: line.unit ?? displayUnit });
      continue;
    }

    const q0 = Number(existing.quantity);
    const q1 = Number(line.quantity);
    const totalQty = q0 + q1;

    let unitPrice = existing.unitPrice;
    if (line.unitPrice != null && existing.unitPrice != null) {
      unitPrice = round2((Number(existing.unitPrice) * q0 + Number(line.unitPrice) * q1) / totalQty);
    } else if (line.unitPrice != null) {
      unitPrice = line.unitPrice;
    }

    if (
      existing.batchCode &&
      line.batchCode &&
      existing.batchCode !== line.batchCode
    ) {
      const label = resolveName?.(line.resourceId) ?? 'Item';
      throw new Error(`${label}: conflicting batch codes on lines with the same unit.`);
    }

    byKey.set(key, {
      ...existing,
      quantity: totalQty,
      unitPrice,
      batchCode: existing.batchCode ?? line.batchCode,
    });
  }

  return [...byKey.values()];
}