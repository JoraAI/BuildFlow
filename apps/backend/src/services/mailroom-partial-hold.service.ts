import { randomUUID } from 'crypto';
import type { MailroomPartialReasonCategory } from '@prisma/client';
import type { MailroomLane } from '@prisma/client';
import {
  isMailroomOutstandingDelayed,
  mailroomOutstandingCalendarDays,
  mailroomStageFromLane,
  mailroomLaneForStage,
  isMailroomStageTransitionAllowed,
  todayDateOnly,
  type MailroomLinePartialReasonInput,
} from '@buildflow/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../utils/errors';

export type PartialHoldView = {
  reasonCategory: MailroomPartialReasonCategory;
  explanation: string;
  partialSinceAt: string;
  outstandingDays: number;
  delayed: boolean;
  expectedResolutionAt: string | null;
  assignedTo: string | null;
};

export function partialHoldToView(
  hold: {
    reasonCategory: MailroomPartialReasonCategory;
    explanation: string;
    partialSinceAt: Date;
    expectedResolutionAt: Date | null;
    assignedTo: string | null;
  },
  today = todayDateOnly(),
): PartialHoldView {
  const partialSinceAt = hold.partialSinceAt.toISOString();
  const outstandingDays = mailroomOutstandingCalendarDays(hold.partialSinceAt, today);
  return {
    reasonCategory: hold.reasonCategory,
    explanation: hold.explanation,
    partialSinceAt,
    outstandingDays,
    delayed: isMailroomOutstandingDelayed(hold.partialSinceAt, today),
    expectedResolutionAt: hold.expectedResolutionAt
      ? hold.expectedResolutionAt.toISOString().slice(0, 10)
      : null,
    assignedTo: hold.assignedTo,
  };
}

export function assertMailroomLaneTransition(fromLane: MailroomLane, toLane: MailroomLane): void {
  const from = mailroomStageFromLane(fromLane);
  const to = mailroomStageFromLane(toLane);
  if (!isMailroomStageTransitionAllowed(from, to)) {
    throw ApiError.badRequest(`Cannot move from ${from} to ${to}`);
  }
}

export async function applyPartialHoldsForLines(
  companyId: string,
  userId: string,
  reasons: MailroomLinePartialReasonInput[],
): Promise<void> {
  const now = new Date();
  for (const r of reasons) {
    const line = await prisma.salesOrderLine.findFirst({
      where: { id: r.salesOrderLineId, salesOrder: { companyId } },
      select: { id: true },
    });
    if (!line) throw ApiError.badRequest('Invalid line for partial reason');

    await prisma.salesOrderLinePartialHold.updateMany({
      where: { companyId, salesOrderLineId: r.salesOrderLineId, active: true },
      data: { active: false, clearedAt: now },
    });

    const holdId = randomUUID();
    await prisma.salesOrderLinePartialHold.create({
      data: {
        id: holdId,
        companyId,
        salesOrderLineId: r.salesOrderLineId,
        active: true,
        partialSinceAt: now,
        reasonCategory: r.reasonCategory as MailroomPartialReasonCategory,
        explanation: r.explanation,
        expectedResolutionAt: r.expectedResolutionAt
          ? new Date(`${r.expectedResolutionAt}T12:00:00.000Z`)
          : null,
        assignedTo: r.assignedTo ?? null,
      },
    });

    await prisma.mailroomPartialReasonAudit.create({
      data: {
        id: randomUUID(),
        partialHoldId: holdId,
        salesOrderLineId: r.salesOrderLineId,
        previousReason: null,
        newReason: r.reasonCategory as MailroomPartialReasonCategory,
        previousExplanation: null,
        newExplanation: r.explanation,
        updatedBy: userId,
      },
    });
  }
}

export async function clearActivePartialHolds(
  companyId: string,
  salesOrderLineIds: string[],
): Promise<void> {
  if (salesOrderLineIds.length === 0) return;
  const now = new Date();
  await prisma.salesOrderLinePartialHold.updateMany({
    where: { companyId, salesOrderLineId: { in: salesOrderLineIds }, active: true },
    data: { active: false, clearedAt: now },
  });
}

export async function patchPartialReasonForLine(
  companyId: string,
  userId: string,
  input: MailroomLinePartialReasonInput,
): Promise<PartialHoldView> {
  const hold = await prisma.salesOrderLinePartialHold.findFirst({
    where: {
      companyId,
      salesOrderLineId: input.salesOrderLineId,
      active: true,
    },
  });
  if (!hold) throw ApiError.notFound('No active partial hold on this line');

  await prisma.mailroomPartialReasonAudit.create({
    data: {
      id: randomUUID(),
      partialHoldId: hold.id,
      salesOrderLineId: input.salesOrderLineId,
      previousReason: hold.reasonCategory,
      newReason: input.reasonCategory as MailroomPartialReasonCategory,
      previousExplanation: hold.explanation,
      newExplanation: input.explanation,
      updatedBy: userId,
    },
  });

  const updated = await prisma.salesOrderLinePartialHold.update({
    where: { id: hold.id },
    data: {
      reasonCategory: input.reasonCategory as MailroomPartialReasonCategory,
      explanation: input.explanation,
      expectedResolutionAt: input.expectedResolutionAt
        ? new Date(`${input.expectedResolutionAt}T12:00:00.000Z`)
        : null,
      assignedTo: input.assignedTo ?? null,
    },
  });

  return partialHoldToView(updated);
}

export function laneForStageOrThrow(stage: string): MailroomLane {
  const lane = mailroomLaneForStage(stage as never);
  if (!lane) throw ApiError.badRequest('Invalid mailroom stage');
  return lane as MailroomLane;
}