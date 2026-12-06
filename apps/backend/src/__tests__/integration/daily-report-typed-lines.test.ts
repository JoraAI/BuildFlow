/**
 * Daily report typed sections: labour + equipment lines with server-resolved
 * rate/cost snapshots; materials snapshot too; type guards; stock untouched.
 */
import { prisma } from '../../lib/prisma';
import { loginAs, authGet, authPost, authPut, getProjectId } from './test-helpers';

const OWNER = 'owner@reddyconst.com';
const uniq = Date.now().toString().slice(-7);

describe('Daily report labour & equipment lines (integration)', () => {
  let token: string;
  let projectId: string;
  let masonId: string; // LABOUR, day rate
  let hourlyLabourId: string; // LABOUR, hour rate
  let excavatorId: string; // EQUIPMENT, hour rate
  let cementId: string; // MATERIAL
  const createdResourceIds: string[] = [];
  let seq = 0;
  // 1991 dates never collide with seed data or the no-future-report rule.
  const nextDate = () => {
    seq += 1;
    return `1991-${String(((seq - 1) % 12) + 1).padStart(2, '0')}-${String(((seq - 1) % 27) + 1).padStart(2, '0')}`;
  };

  async function makeResource(body: Record<string, unknown>): Promise<string> {
    const res = await authPost(token, '/api/resources', body);
    expect(res.status).toBe(201);
    createdResourceIds.push(res.body.data.id);
    return res.body.data.id;
  }

  beforeAll(async () => {
    token = await loginAs(OWNER);
    projectId = await getProjectId(token, 'NH45');
    masonId = await makeResource({ name: `Mason ${uniq}`, type: 'LABOUR', unit: 'day', rate: 800 });
    hourlyLabourId = await makeResource({ name: `Welder ${uniq}`, type: 'LABOUR', unit: 'hr', rate: 100 });
    excavatorId = await makeResource({ name: `Excavator ${uniq}`, type: 'EQUIPMENT', unit: 'hr', rate: 1500 });
    cementId = await makeResource({ name: `Cement ${uniq}`, type: 'MATERIAL', unit: 'bag', rate: 400 });
  });

  afterAll(async () => {
    try {
      await prisma.dailyReport.deleteMany({
        where: { reportDate: { gte: new Date('1991-01-01'), lt: new Date('1992-01-01') } },
      });
      await prisma.resource.deleteMany({ where: { id: { in: createdResourceIds } } });
    } catch {
      // Best-effort cleanup.
    }
  });

  it('saves labour + equipment + material lines with a cost snapshot and totals', async () => {
    const res = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      deductStock: false,
      materialUsages: [{ resourceId: cementId, quantityUsed: 10 }],
      labourLines: [
        { resourceId: masonId, workersCount: 5 }, // day rate: 5 x 800 = 4000
        { resourceId: hourlyLabourId, workersCount: 2, hours: 6 }, // hour rate: 2 x 6 x 100 = 1200
        { trade: 'Helper (unlisted)', workersCount: 4 }, // no resource: no cost
      ],
      equipmentLines: [{ resourceId: excavatorId, quantity: 6, fuelLitres: 40 }], // 6 x 1500 = 9000
    });
    expect(res.status).toBe(201);
    const d = res.body.data;

    expect(d.labourLines).toHaveLength(3);
    const mason = d.labourLines.find((l: { trade: string }) => l.trade === `Mason ${uniq}`);
    expect(mason.amount).toBeCloseTo(4000, 2);
    expect(mason.rate).toBeCloseTo(800, 2);
    expect(mason.rateSource).toBeTruthy();
    const welder = d.labourLines.find((l: { trade: string }) => l.trade === `Welder ${uniq}`);
    expect(welder.amount).toBeCloseTo(1200, 2);
    const helper = d.labourLines.find((l: { trade: string }) => l.trade === 'Helper (unlisted)');
    expect(helper.amount).toBeNull();

    expect(d.equipmentLines).toHaveLength(1);
    expect(d.equipmentLines[0].amount).toBeCloseTo(9000, 2);
    expect(d.equipmentLines[0].fuelLitres).toBeCloseTo(40, 2);

    expect(d.materialUsages[0].amount).toBeCloseTo(4000, 2);
    expect(d.costSummary.labour).toBeCloseTo(5200, 2);
    expect(d.costSummary.equipment).toBeCloseTo(9000, 2);
    expect(d.costSummary.materials).toBeCloseTo(4000, 2);
    expect(d.costSummary.total).toBeCloseTo(18200, 2);

    // Headcount defaults to the labour total when not typed.
    expect(d.workersCount).toBe(11);

    const detail = await authGet(token, `/api/reports/${d.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.labourLines).toHaveLength(3);
    expect(detail.body.data.equipmentLines).toHaveLength(1);
    expect(detail.body.data.costSummary.total).toBeCloseTo(18200, 2);
  });

  it('keeps an explicit workersCount over the labour-line total', async () => {
    const res = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      workersCount: 30,
      labourLines: [{ resourceId: masonId, workersCount: 5 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.workersCount).toBe(30);
  });

  it('rejects wrong resource types and bad input', async () => {
    const wrongLabour = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      labourLines: [{ resourceId: excavatorId, workersCount: 1 }],
    });
    expect(wrongLabour.status).toBe(400);

    const wrongEquip = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      equipmentLines: [{ resourceId: masonId, quantity: 2 }],
    });
    expect(wrongEquip.status).toBe(400);

    const noTrade = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      labourLines: [{ workersCount: 3 }],
    });
    expect(noTrade.status).toBe(422);

    const zeroQty = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      equipmentLines: [{ resourceId: excavatorId, quantity: 0 }],
    });
    expect(zeroQty.status).toBe(422);
  });

  it('does not deplete stock for labour/equipment lines and is not blocked by missing stock', async () => {
    const res = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      deductStock: true,
      labourLines: [{ resourceId: masonId, workersCount: 2 }],
      equipmentLines: [{ resourceId: excavatorId, quantity: 3 }],
    });
    expect(res.status).toBe(201);
    const movements = await prisma.stockMovement.count({
      where: { referenceType: 'DAILY_REPORT', referenceId: res.body.data.id },
    });
    expect(movements).toBe(0);
  });

  it('replaces typed lines on update and leaves them alone when omitted', async () => {
    const created = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      labourLines: [{ resourceId: masonId, workersCount: 5 }],
      equipmentLines: [{ resourceId: excavatorId, quantity: 2 }],
    });
    expect(created.status).toBe(201);
    const id = created.body.data.id;

    const keep = await authPut(token, `/api/reports/${id}`, { workDone: 'Updated text only' });
    expect(keep.status).toBe(200);
    expect(keep.body.data.labourLines).toHaveLength(1);
    expect(keep.body.data.equipmentLines).toHaveLength(1);

    const replace = await authPut(token, `/api/reports/${id}`, {
      labourLines: [{ resourceId: masonId, workersCount: 8 }],
      equipmentLines: [],
    });
    expect(replace.status).toBe(200);
    expect(replace.body.data.labourLines).toHaveLength(1);
    expect(replace.body.data.labourLines[0].workersCount).toBe(8);
    expect(replace.body.data.labourLines[0].amount).toBeCloseTo(6400, 2);
    expect(replace.body.data.equipmentLines).toHaveLength(0);
  });
});

describe('Daily report subcontract lines (integration)', () => {
  let token: string;
  let projectId: string;
  let woId: string;
  let lineId: string;
  const woNumber = `WO-RPT-${Date.now().toString().slice(-7)}`;
  let seq = 0;
  const nextDate = () => {
    seq += 1;
    return `1992-${String(((seq - 1) % 12) + 1).padStart(2, '0')}-${String(((seq - 1) % 27) + 1).padStart(2, '0')}`;
  };

  beforeAll(async () => {
    token = await loginAs(OWNER);
    projectId = await getProjectId(token, 'NH45');
    const subs = await authGet(token, '/api/subcontractors');
    const sub = (subs.body.data as Array<{ id: string }>)[0];
    expect(sub).toBeTruthy();
    const wo = await authPost(token, `/api/projects/${projectId}/subcontract/work-orders`, {
      subcontractorId: sub!.id,
      woNumber,
      scope: 'Retaining wall',
      contractValue: 100000,
      retentionPct: 0,
      advanceAmount: 0,
      lines: [{ description: 'RCC retaining wall', unit: 'cum', contractQty: 100, rate: 1000 }],
    });
    expect(wo.status).toBe(201);
    woId = wo.body.data.id;
    lineId = wo.body.data.contractLines[0].id;
    const activate = await authPut(token, `/api/projects/${projectId}/subcontract/work-orders/${woId}`, {
      status: 'ACTIVE',
    });
    expect(activate.status).toBe(200);
  });

  afterAll(async () => {
    try {
      await prisma.dailyReport.deleteMany({
        where: { reportDate: { gte: new Date('1992-01-01'), lt: new Date('1993-01-01') } },
      });
      await prisma.subcontractWorkOrder.deleteMany({ where: { id: woId } });
    } catch {
      // Best-effort cleanup.
    }
  });

  const summary = async () => {
    const r = await authGet(token, `/api/projects/${projectId}/subcontract/work-orders/${woId}/summary`);
    expect(r.status).toBe(200);
    return r.body.data.lines.find((l: { id: string }) => l.id === lineId) as {
      reportedQty: number;
      unmeasuredReportedQty: number;
      certifiedQty: number;
    };
  };

  it('records subcontract work without touching certified quantity, and proposes it for measurement', async () => {
    const res = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      subcontractLines: [{ workOrderId: woId, workOrderLineId: lineId, quantity: 12.5, notes: 'Footing done' }],
    });
    expect(res.status).toBe(201);
    const line = res.body.data.subcontractLines[0];
    expect(line.quantity).toBeCloseTo(12.5, 3);
    expect(line.unit).toBe('cum');
    expect(line.description).toBe('RCC retaining wall');
    expect(line.workOrder.woNumber).toBe(woNumber);

    const second = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      subcontractLines: [{ workOrderId: woId, workOrderLineId: lineId, quantity: 7.5 }],
    });
    expect(second.status).toBe(201);

    let s = await summary();
    expect(s.reportedQty).toBeCloseTo(20, 3);
    expect(s.unmeasuredReportedQty).toBeCloseTo(20, 3);
    expect(s.certifiedQty).toBe(0); // reported work never certifies anything

    // A measurement sheet for part of it reduces the unmeasured proposal.
    const meas = await authPost(token, `/api/projects/${projectId}/subcontract/work-orders/${woId}/measurements`, {
      periodLabel: 'Test period',
      lines: [{ description: 'RCC retaining wall', quantity: 15, unit: 'cum', rate: 1000, workOrderLineId: lineId }],
    });
    expect(meas.status).toBe(201);
    s = await summary();
    expect(s.reportedQty).toBeCloseTo(20, 3);
    expect(s.unmeasuredReportedQty).toBeCloseTo(5, 3);
    expect(s.certifiedQty).toBe(0); // still draft
  });

  it('rejects lines for unknown work orders, foreign contract lines and inactive work orders', async () => {
    const unknown = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      subcontractLines: [{ workOrderId: '00000000-0000-4000-8000-000000000000', quantity: 1 }],
    });
    expect(unknown.status).toBe(400);

    const badLine = await authPost(token, `/api/projects/${projectId}/reports`, {
      reportDate: nextDate(),
      subcontractLines: [{ workOrderId: woId, workOrderLineId: '00000000-0000-4000-8000-000000000000', quantity: 1 }],
    });
    expect(badLine.status).toBe(400);

    const cancel = await authPut(token, `/api/projects/${projectId}/subcontract/work-orders/${woId}`, {
      status: 'CANCELLED',
    });
    if (cancel.status === 200) {
      const inactive = await authPost(token, `/api/projects/${projectId}/reports`, {
        reportDate: nextDate(),
        subcontractLines: [{ workOrderId: woId, workOrderLineId: lineId, quantity: 1 }],
      });
      expect(inactive.status).toBe(400);
    }
  });
});

