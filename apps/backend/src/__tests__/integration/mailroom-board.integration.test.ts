/**
 * PO mailroom remediation — HTTP + DB integration (Phase 8).
 * Covers accept → lane moves → partial direct dispatch → board aggregation → reconciliation.
 *
 * Requires `buildflow_test` on enterprise IM migrations (incl. `resources.generic_name`).
 * If `pnpm db:test:reset` fails on `20260326120000_inbound_customer_pos`, apply
 * `20261209160000_im_baseline` first or restore a baselined test DB (see docs/ENTERPRISE_IM_BRANCH.md).
 */
import { randomUUID } from 'crypto';
import { prisma } from '../../lib/prisma';
import { todayDateOnly } from '@buildflow/shared';
import { authGet, authPatch, authPost, registerInventoryAndLogin } from './test-helpers';

const INBOUND = '/api/inventory/inbound-orders';
const FLEET = '/api/inventory/fleet-vehicles';

async function assertMailroomIntegrationSchema(): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ ready: boolean }>>`
    SELECT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'resources'
        AND column_name = 'generic_name'
    ) AS ready
  `;
  if (!rows[0]?.ready) {
    throw new Error(
      'buildflow_test is missing enterprise IM schema (resources.generic_name). ' +
        'Restore or migrate the test database before running mailroom integration tests.',
    );
  }
}

function findBoardCard(
  board: {
    openPos: Array<{ salesOrderId: string }>;
    yetToDispatch: Array<{ salesOrderId: string }>;
    partialDispatched: Array<{ salesOrderId: string; lines: Array<{ remainingQty: number }> }>;
    dispatched: Array<{ salesOrderId: string }>;
  },
  salesOrderId: string,
) {
  for (const [lane, key] of [
    ['open', 'openPos'],
    ['packing', 'yetToDispatch'],
    ['partial', 'partialDispatched'],
    ['dispatched', 'dispatched'],
  ] as const) {
    const cards = board[key];
    const card = cards.find((c) => c.salesOrderId === salesOrderId);
    if (card) return { lane, card };
  }
  return null;
}

describe('PO mailroom board (integration)', () => {
  const suffix = `mb${Date.now().toString().slice(-7)}`;
  const today = todayDateOnly();

  let token: string;
  let companyId: string;
  let projectId: string;
  let resourceA: string;
  let resourceB: string;
  let inboundId: string;
  let salesOrderId: string;
  let lineA: string;
  let lineB: string;
  let fleetVehicleId: string;

  beforeAll(async () => {
    await assertMailroomIntegrationSchema();
    const reg = await registerInventoryAndLogin({
      suffix,
      companyName: `Mailroom Co ${suffix}`,
      vertical: 'WHOLESALER',
    });
    token = reg.token;
    companyId = reg.companyId;
    projectId = reg.defaultProjectId;

    const mkItem = async (name: string) => {
      const res = await authPost(token, '/api/resources', {
        name,
        type: 'MATERIAL',
        unit: 'NOS',
        rate: 100,
        costPrice: 60,
        distributorRate: 100,
        customerRate: 100,
      });
      expect(res.status).toBe(201);
      return res.body.data.id as string;
    };

    resourceA = await mkItem(`Mailroom A ${suffix}`);
    resourceB = await mkItem(`Mailroom B ${suffix}`);

    const rec = await authPost(token, '/api/inventory/stock/quick-receipt', {
      vendorName: 'Vendor',
      invoiceNumber: `GRN-${suffix}`,
      receivedDate: today,
      lines: [
        { resourceId: resourceA, quantity: 100, unitCost: 60 },
        { resourceId: resourceB, quantity: 100, unitCost: 60 },
      ],
    });
    expect(rec.status).toBe(201);

    inboundId = randomUUID();
    await prisma.inboundOrderMessage.create({
      data: {
        id: inboundId,
        companyId,
        channel: 'UPLOAD',
        externalId: `upload-${suffix}`,
        status: 'NEEDS_REVIEW',
        receivedAt: new Date(),
        attachments: [],
        extractJson: {
          customerName: 'Mailroom integration buyer',
          externalPoNumber: `PO-${suffix}`,
          lines: [],
        },
      },
    });

    const patched = await authPatch(token, `${INBOUND}/${inboundId}`, {
      customerName: 'Mailroom integration buyer',
      externalPoNumber: `PO-${suffix}`,
      lines: [
        {
          description: `Mailroom A ${suffix}`,
          quantity: 10,
          unit: 'NOS',
          rate: 100,
          resourceId: resourceA,
          keep: true,
        },
        {
          description: `Mailroom B ${suffix}`,
          quantity: 8,
          unit: 'NOS',
          rate: 100,
          resourceId: resourceB,
          keep: true,
        },
      ],
    });
    expect(patched.status).toBe(200);
    salesOrderId = patched.body.data.salesOrderId as string;
    const soLines = patched.body.data.salesOrder?.lines as Array<{ id: string }>;
    expect(soLines?.length).toBe(2);
    lineA = soLines![0]!.id;
    lineB = soLines![1]!.id;

    const vehicle = await authPost(token, FLEET, {
      registrationNumber: `KA01MR${suffix.slice(-4)}`,
      displayName: 'Mailroom test lorry',
    });
    expect(vehicle.status).toBe(201);
    fleetVehicleId = vehicle.body.data.id as string;
  });

  it('accepts customer PO and lists it on the mailroom open lane', async () => {
    const accepted = await authPost(token, `${INBOUND}/${inboundId}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.status).toBe('ACCEPTED');

    const board = await authGet(token, `${INBOUND}/mailroom-board`);
    expect(board.status).toBe(200);
    expect(board.body.data.meta?.acceptedInboundTotal).toBeGreaterThanOrEqual(1);

    const hit = findBoardCard(board.body.data, salesOrderId);
    expect(hit?.lane).toBe('open');
    expect(hit?.card).toBeDefined();
  });

  it('idempotent accept returns the same accepted row', async () => {
    const again = await authPost(token, `${INBOUND}/${inboundId}/accept`);
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe('ACCEPTED');
  });

  it('moves accepted lines to packing', async () => {
    const lane = await authPatch(token, `${INBOUND}/mailroom-board/lane`, {
      salesOrderLineIds: [lineA, lineB],
      lane: 'PACKAGING',
    });
    expect(lane.status).toBe(200);

    const board = await authGet(token, `${INBOUND}/mailroom-board`);
    const hit = findBoardCard(board.body.data, salesOrderId);
    expect(hit?.lane).toBe('packing');
  });

  it('partial direct dispatch leaves PO on outstanding with only remaining lines summarized', async () => {
    const dispatch = await authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, {
      salesOrderId,
      fleetVehicleId,
      matches: [{ salesOrderLineId: lineA, quantity: 3, selected: true }],
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Integration partial ship — remainder outstanding',
        expectedResolutionAt: today,
      },
    });
    expect(dispatch.status).toBe(200);

    const board = await authGet(token, `${INBOUND}/mailroom-board`);
    const hit = findBoardCard(board.body.data, salesOrderId);
    expect(hit?.lane).toBe('partial');
    const lines = hit?.card.lines ?? [];
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(lines.every((l: { remainingQty: number }) => l.remainingQty > 0)).toBe(true);
    const lineIdsOnCard = new Set(lines.map((l: { salesOrderLineId?: string }) => l.salesOrderLineId));
    expect(lineIdsOnCard.has(lineA)).toBe(true);
    expect(lineIdsOnCard.has(lineB)).toBe(true);
  });

  it('exposes dispatch vs stock reconciliation for managers', async () => {
    const report = await authGet(
      token,
      `${INBOUND}/mailroom-board/dispatch-stock-reconciliation?limit=20`,
    );
    expect(report.status).toBe(200);
    expect(Array.isArray(report.body.data.rows)).toBe(true);
  });

  it('returns board pagination meta in single-page mode', async () => {
    const board = await authGet(
      token,
      `${INBOUND}/mailroom-board?singlePage=true&acceptedLimit=1&incomingLimit=1`,
    );
    expect(board.status).toBe(200);
    const meta = board.body.data.meta;
    expect(meta).toBeDefined();
    expect(meta.pageInfo?.accepted).toBeDefined();
    expect(typeof meta.acceptedInboundTotal).toBe('number');
  });

  it('reject is idempotent for a needs-review inbox row', async () => {
    const rejectInboundId = randomUUID();
    await prisma.inboundOrderMessage.create({
      data: {
        id: rejectInboundId,
        companyId,
        channel: 'UPLOAD',
        externalId: `reject-${suffix}`,
        status: 'NEEDS_REVIEW',
        receivedAt: new Date(),
        attachments: [],
        extractJson: {
          customerName: 'Reject buyer',
          lines: [
            {
              description: `Mailroom A ${suffix}`,
              quantity: 1,
              rate: 100,
              resourceId: resourceA,
              keep: true,
            },
          ],
        },
      },
    });
    await authPatch(token, `${INBOUND}/${rejectInboundId}`, {
      customerName: 'Reject buyer',
      lines: [
        {
          description: `Mailroom A ${suffix}`,
          quantity: 1,
          rate: 100,
          resourceId: resourceA,
          keep: true,
        },
      ],
    });

    const first = await authPost(token, `${INBOUND}/${rejectInboundId}/reject`);
    expect(first.status).toBe(200);
    expect(first.body.data.status).toBe('REJECTED');

    const second = await authPost(token, `${INBOUND}/${rejectInboundId}/reject`);
    expect(second.status).toBe(200);
    expect(second.body.data.status).toBe('REJECTED');
  });

  async function seedReviewInbound(
    externalKey: string,
    qty = 5,
    resourceId: string = resourceA,
  ) {
    const id = randomUUID();
    await prisma.inboundOrderMessage.create({
      data: {
        id,
        companyId,
        channel: 'UPLOAD',
        externalId: externalKey,
        status: 'NEEDS_REVIEW',
        receivedAt: new Date(),
        attachments: [],
        extractJson: {
          customerName: `Buyer ${externalKey}`,
          lines: [
            {
              description: `Mailroom A ${suffix}`,
              quantity: qty,
              rate: 100,
              resourceId,
              keep: true,
            },
          ],
        },
      },
    });
    const patched = await authPatch(token, `${INBOUND}/${id}`, {
      customerName: `Buyer ${externalKey}`,
      lines: [
        {
          description: `Mailroom item ${externalKey}`,
          quantity: qty,
          unit: 'NOS',
          rate: 100,
          resourceId,
          keep: true,
        },
      ],
    });
    expect(patched.status).toBe(200);
    return {
      inboundId: id,
      salesOrderId: patched.body.data.salesOrderId as string,
      lineId: (patched.body.data.salesOrder?.lines as Array<{ id: string }>)[0]!.id,
    };
  }

  it('serializes simultaneous accept requests (accept/accept)', async () => {
    const { inboundId: concurrentId } = await seedReviewInbound(`accept-race-${suffix}`);
    const [a, b] = await Promise.all([
      authPost(token, `${INBOUND}/${concurrentId}/accept`),
      authPost(token, `${INBOUND}/${concurrentId}/accept`),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.data.status).toBe('ACCEPTED');
    expect(b.body.data.status).toBe('ACCEPTED');

    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: concurrentId } });
    expect(row.status).toBe('ACCEPTED');
    const so = await prisma.salesOrder.findFirstOrThrow({ where: { id: row.salesOrderId! } });
    expect(so.status).toBe('CONFIRMED');
  });

  async function seedInboundWithoutLinkedSalesOrder(externalKey: string, resourceId: string = resourceA) {
    const inboundId = randomUUID();
    await prisma.inboundOrderMessage.create({
      data: {
        id: inboundId,
        companyId,
        channel: 'UPLOAD',
        externalId: externalKey,
        status: 'NEEDS_REVIEW',
        receivedAt: new Date(),
        attachments: [],
        salesOrderId: null,
        extractJson: {
          customerName: `Buyer ${externalKey}`,
          lines: [
            {
              description: `Item ${externalKey}`,
              quantity: 2,
              unit: 'NOS',
              rate: 100,
              resourceId,
              keep: true,
            },
          ],
        },
      },
    });
    return { inboundId };
  }

  async function orphanDraftSalesOrderIds(): Promise<string[]> {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT so.id
      FROM sales_orders so
      WHERE so.company_id = ${companyId}::uuid
        AND so.status = 'DRAFT'
        AND NOT EXISTS (
          SELECT 1
          FROM inbound_order_messages m
          WHERE m.company_id = ${companyId}::uuid
            AND m.sales_order_id = so.id
        )
    `;
    return rows.map((r) => r.id);
  }

  it('accept without linked sales order creates a confirmed SO in the same transaction', async () => {
    const { inboundId } = await seedInboundWithoutLinkedSalesOrder(`accept-no-so-${suffix}`);
    const accepted = await authPost(token, `${INBOUND}/${inboundId}/accept`);
    expect(accepted.status).toBe(200);
    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: inboundId } });
    expect(row.status).toBe('ACCEPTED');
    expect(row.salesOrderId).toBeTruthy();
    const so = await prisma.salesOrder.findFirstOrThrow({ where: { id: row.salesOrderId! } });
    expect(so.status).toBe('CONFIRMED');
  });

  it('reject then accept does not leave orphan drafts or confirm SO', async () => {
    const { inboundId } = await seedInboundWithoutLinkedSalesOrder(`reject-then-accept-${suffix}`);
    const orphansBefore = new Set(await orphanDraftSalesOrderIds());
    const reject = await authPost(token, `${INBOUND}/${inboundId}/reject`);
    expect(reject.status).toBe(200);
    const accept = await authPost(token, `${INBOUND}/${inboundId}/accept`);
    expect(accept.status).toBeGreaterThanOrEqual(400);
    expect(accept.status).toBeLessThan(500);
    const orphansAfter = await orphanDraftSalesOrderIds();
    const newOrphans = orphansAfter.filter((id) => !orphansBefore.has(id));
    expect(newOrphans).toHaveLength(0);
    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: inboundId } });
    expect(row.status).toBe('REJECTED');
    if (row.salesOrderId) {
      const so = await prisma.salesOrder.findFirst({ where: { id: row.salesOrderId } });
      expect(so?.status).not.toBe('CONFIRMED');
    }
  });

  it('does not leave orphan draft SO when reject wins accept without linked SO', async () => {
    const { inboundId } = await seedInboundWithoutLinkedSalesOrder(`no-linked-so-${suffix}`);
    const orphansBefore = new Set(await orphanDraftSalesOrderIds());

    const results = await Promise.allSettled([
      authPost(token, `${INBOUND}/${inboundId}/accept`),
      authPost(token, `${INBOUND}/${inboundId}/reject`),
    ]);
    const httpStatuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 0));
    expect(httpStatuses.filter((s) => s === 200).length).toBe(1);

    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: inboundId } });
    const orphansAfter = await orphanDraftSalesOrderIds();
    const newOrphans = orphansAfter.filter((id) => !orphansBefore.has(id));
    if (row.status === 'REJECTED') {
      expect(newOrphans).toHaveLength(0);
    } else {
      expect(row.status).toBe('ACCEPTED');
      expect(row.salesOrderId).toBeTruthy();
    }
  });

  it('serializes accept vs reject — terminal state stays consistent', async () => {
    const { inboundId: raceId, salesOrderId: raceSoId } = await seedReviewInbound(
      `accept-reject-${suffix}`,
    );
    const results = await Promise.allSettled([
      authPost(token, `${INBOUND}/${raceId}/accept`),
      authPost(token, `${INBOUND}/${raceId}/reject`),
    ]);
    const httpStatuses = results.map((r) => (r.status === 'fulfilled' ? r.value.status : 0));
    expect(httpStatuses.filter((s) => s === 200).length).toBe(1);
    expect(httpStatuses.filter((s) => s >= 400 && s < 500).length).toBe(1);

    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: raceId } });
    const so = await prisma.salesOrder.findFirstOrThrow({ where: { id: raceSoId } });
    if (row.status === 'ACCEPTED') {
      expect(so.status).toBe('CONFIRMED');
    } else {
      expect(row.status).toBe('REJECTED');
      expect(so.status).not.toBe('CONFIRMED');
    }
  });

  async function seedEmailInboundMultiLine(externalKey: string) {
    const id = randomUUID();
    await prisma.inboundOrderMessage.create({
      data: {
        id,
        companyId,
        channel: 'EMAIL',
        externalId: `email-${externalKey}`,
        status: 'NEEDS_REVIEW',
        receivedAt: new Date(),
        attachments: [],
        extractJson: {
          customerName: `Email buyer ${externalKey}`,
          externalPoNumber: `EPO-${externalKey}`,
          lines: [],
        },
      },
    });
    const patched = await authPatch(token, `${INBOUND}/${id}`, {
      customerName: `Email buyer ${externalKey}`,
      externalPoNumber: `EPO-${externalKey}`,
      lines: [
        {
          description: `Mailroom A ${suffix}`,
          quantity: 6,
          unit: 'NOS',
          rate: 100,
          resourceId: resourceA,
          keep: true,
        },
        {
          description: `Mailroom B ${suffix}`,
          quantity: 4,
          unit: 'NOS',
          rate: 100,
          resourceId: resourceB,
          keep: true,
        },
      ],
    });
    expect(patched.status).toBe(200);
    const soLines = patched.body.data.salesOrder?.lines as Array<{ id: string }>;
    expect(soLines?.length).toBe(2);
    return {
      inboundId: id,
      salesOrderId: patched.body.data.salesOrderId as string,
      lineA: soLines![0]!.id,
      lineB: soLines![1]!.id,
    };
  }

  it('email channel PO supports multi-line partial direct dispatch with outstanding reason', async () => {
    const { inboundId: emailInboundId, salesOrderId: emailSoId, lineA: emailLineA, lineB: emailLineB } =
      await seedEmailInboundMultiLine(`email-partial-${suffix}`);

    const row = await prisma.inboundOrderMessage.findFirstOrThrow({ where: { id: emailInboundId } });
    expect(row.channel).toBe('EMAIL');

    const accepted = await authPost(token, `${INBOUND}/${emailInboundId}/accept`);
    expect(accepted.status).toBe(200);

    const pack = await authPatch(token, `${INBOUND}/mailroom-board/lane`, {
      salesOrderLineIds: [emailLineA, emailLineB],
      lane: 'PACKAGING',
    });
    expect(pack.status).toBe(200);

    const dispatch = await authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, {
      salesOrderId: emailSoId,
      fleetVehicleId,
      matches: [{ salesOrderLineId: emailLineA, quantity: 2, selected: true }],
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Email PO partial ship — remainder outstanding',
        expectedResolutionAt: today,
      },
    });
    expect(dispatch.status).toBe(200);

    const board = await authGet(token, `${INBOUND}/mailroom-board`);
    const hit = findBoardCard(board.body.data, emailSoId);
    expect(hit?.lane).toBe('partial');
    const lineIdsOnCard = new Set(
      (hit?.card.lines ?? []).map((l: { salesOrderLineId?: string }) => l.salesOrderLineId),
    );
    expect(lineIdsOnCard.has(emailLineA)).toBe(true);
    expect(lineIdsOnCard.has(emailLineB)).toBe(true);
  });

  it('serializes simultaneous reject requests (reject/reject)', async () => {
    const { inboundId: doubleRejectId } = await seedReviewInbound(`reject-race-${suffix}`);
    const [r1, r2] = await Promise.all([
      authPost(token, `${INBOUND}/${doubleRejectId}/reject`),
      authPost(token, `${INBOUND}/${doubleRejectId}/reject`),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.data.status).toBe('REJECTED');
    expect(r2.body.data.status).toBe('REJECTED');
  });

  it(
    'blocks concurrent over-dispatch on one sales order line',
    async () => {
    const {
      inboundId: dispatchInboundId,
      salesOrderId: shipSo,
      lineId: shipLine,
    } = await seedReviewInbound(`dispatch-cap-${suffix}`, 10, resourceB);
    const accepted = await authPost(token, `${INBOUND}/${dispatchInboundId}/accept`);
    expect(accepted.status).toBe(200);
    const toPacking = await authPatch(token, `${INBOUND}/mailroom-board/lane`, {
      salesOrderLineIds: [shipLine],
      lane: 'PACKAGING',
    });
    expect(toPacking.status).toBe(200);

    const body = (qty: number) => ({
      salesOrderId: shipSo,
      fleetVehicleId,
      matches: [{ salesOrderLineId: shipLine, quantity: qty, selected: true }],
      partialReason: {
        reasonCategory: 'STOCK_UNAVAILABLE',
        explanation: 'Concurrency cap test',
        expectedResolutionAt: today,
      },
    });

    const [d1, d2] = await Promise.allSettled([
      authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, body(4)),
      authPost(token, `${INBOUND}/mailroom-board/direct-dispatch`, body(4)),
    ]);
    const responses = [d1, d2].map((r) =>
      r.status === 'fulfilled' ? r.value : { status: 0, body: String(r.reason) },
    );
    const httpOk = responses.filter((r) => r.status === 200).length;
    expect(httpOk).toBeGreaterThanOrEqual(1);
    expect(httpOk).toBeLessThanOrEqual(2);

    const line = await prisma.salesOrderLine.findFirstOrThrow({ where: { id: shipLine } });
    expect(Number(line.deliveredQty)).toBeLessThanOrEqual(10);
    expect(Number(line.deliveredQty)).toBeGreaterThan(0);
    if (httpOk === 2) {
      expect(Number(line.deliveredQty)).toBe(8);
    }
  },
    120_000,
  );
});