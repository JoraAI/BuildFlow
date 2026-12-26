/**
 * Manual vendor bill lines stored on billSnapshot (inventory IM).
 */
import { prisma } from '../../lib/prisma';
import { createBill, extractBillSnapshotLines } from '../../services/bill.service';

const COMPANY = '00000000-0000-0000-0000-000000000001';
const PROJECT = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-0000-0000-000000000099';

jest.mock('../../lib/prisma', () => ({
  prisma: {
    project: { findFirst: jest.fn() },
    company: { findFirst: jest.fn() },
    vendor: { findFirst: jest.fn() },
    purchaseOrder: { findFirst: jest.fn() },
    bill: { create: jest.fn() },
  },
}));

jest.mock('../../middleware/project-access.middleware', () => ({
  assertCanViewProject: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../lib/id-generator', () => ({
  nextSequentialNumber: jest.fn().mockResolvedValue('BILL-9001'),
}));

jest.mock('../../utils/cache', () => ({
  invalidateCache: jest.fn(),
  cacheKeys: { projectSummary: jest.fn(), dashboard: jest.fn() },
}));

const mockBillCreate = prisma.bill.create as jest.Mock;
const mockProjectFind = prisma.project.findFirst as jest.Mock;
const mockCompanyFind = prisma.company.findFirst as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockProjectFind.mockResolvedValue({ id: PROJECT, companyId: COMPANY });
  mockCompanyFind.mockResolvedValue({ gstin: '36ABCDE1234F1Z5', subscriptionPlan: 'ENTERPRISE' });
});

describe('extractBillSnapshotLines', () => {
  it('maps matchedResourceId to resourceId for AI snapshots', () => {
    const lines = extractBillSnapshotLines({
      source: 'AI_EXTRACT',
      lines: [
        {
          description: 'Cement',
          matchedResourceId: 'res-cement',
          quantity: 10,
          unit: 'bag',
          rate: 400,
          amount: 4000,
          gstRate: 18,
        },
      ],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].resourceId).toBe('res-cement');
    expect(lines[0].amount).toBe(4000);
  });
});

describe('createBill manual lines', () => {
  it('recomputes totals and persists MANUAL snapshot lines (construction tenant)', async () => {
    let capturedSnapshot: unknown;
    mockBillCreate.mockImplementation((args: { data: Record<string, unknown> }) => {
      capturedSnapshot = args.data.billSnapshot;
      return Promise.resolve({
        ...args.data,
        id: 'bill-1',
        status: 'PENDING',
        vendorGstin: null,
        dueDate: null,
        tdsRate: 0,
        attachmentUrl: null,
        paidAmount: 0,
        paidAt: null,
        retentionAmount: 0,
        advanceRecoveryAmount: 0,
        workOrderId: null,
        measurementId: null,
        goodsReceiptId: null,
        isRetentionRelease: false,
        project: { id: PROJECT, name: 'STORE' },
      });
    });

    const result = await createBill(COMPANY, USER, 'OWNER', {
      projectId: PROJECT,
      vendorName: 'ABC Traders',
      billDate: new Date('2025-06-01'),
      subtotal: 999,
      gstAmount: 0,
      category: 'MATERIAL',
      lines: [
        {
          resourceId: '00000000-0000-0000-0000-0000000000a1',
          description: 'Item A',
          quantity: 2,
          unit: 'nos',
          rate: 100,
          amount: 200,
          gstRate: 18,
        },
        {
          resourceId: '00000000-0000-0000-0000-0000000000a2',
          description: 'Item B',
          quantity: 1,
          unit: 'kg',
          rate: 50,
          amount: 50,
          gstRate: 5,
        },
      ],
    });

    expect(result.subtotal).toBe(250);
    expect(result.gstAmount).toBe(38.5);
    expect(result.lines).toHaveLength(2);
    expect(capturedSnapshot).toMatchObject({
      source: 'MANUAL',
      lines: expect.arrayContaining([
        expect.objectContaining({ description: 'Item A', amount: 200 }),
        expect.objectContaining({ description: 'Item B', amount: 50 }),
      ]),
    });
    expect(mockBillCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subtotal: 250, gstAmount: 38.5 }),
      }),
    );
  });

  it('stores misc Other lines and notes without resourceId (inventory tenant)', async () => {
    mockCompanyFind.mockResolvedValue({ gstin: '36ABCDE1234F1Z5', subscriptionPlan: 'INVENTORY' });
    mockBillCreate.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({
        ...args.data,
        id: 'bill-2',
        status: 'PENDING',
        vendorGstin: null,
        dueDate: null,
        tdsRate: 0,
        attachmentUrl: null,
        paidAmount: 0,
        paidAt: null,
        retentionAmount: 0,
        advanceRecoveryAmount: 0,
        workOrderId: null,
        measurementId: null,
        goodsReceiptId: null,
        isRetentionRelease: false,
        project: { id: PROJECT, name: 'STORE' },
      }),
    );

    const result = await createBill(COMPANY, USER, 'OWNER', {
      projectId: PROJECT,
      vendorName: 'Courier Co',
      billDate: new Date('2025-06-02'),
      subtotal: 1,
      gstAmount: 0,
      category: 'OTHER',
      notes: 'June logistics',
      lines: [
        { description: 'Freight', amount: 300, gstRate: 0 },
        { description: 'Loading', amount: 200, gstRate: 18 },
      ],
    });

    expect(result.subtotal).toBe(500);
    expect(result.gstAmount).toBe(36);
    expect(result.notes).toBe('June logistics');
    expect(result.lines?.every((l) => !('resourceId' in l) || !l.resourceId)).toBe(true);
  });

  it('rejects MATERIAL category for inventory tenants', async () => {
    mockCompanyFind.mockResolvedValue({ gstin: '36ABCDE1234F1Z5', subscriptionPlan: 'INVENTORY' });
    await expect(
      createBill(COMPANY, USER, 'OWNER', {
        projectId: PROJECT,
        vendorName: 'ABC Traders',
        billDate: new Date('2025-06-01'),
        subtotal: 100,
        category: 'MATERIAL',
        lines: [{ description: 'Cement', amount: 100, gstRate: 0 }],
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('GRN or scan invoice') });
    expect(mockBillCreate).not.toHaveBeenCalled();
  });

  it('rejects catalog resourceId lines for inventory manual bills', async () => {
    mockCompanyFind.mockResolvedValue({ gstin: '36ABCDE1234F1Z5', subscriptionPlan: 'INVENTORY' });
    await expect(
      createBill(COMPANY, USER, 'OWNER', {
        projectId: PROJECT,
        vendorName: 'ABC Traders',
        billDate: new Date('2025-06-01'),
        subtotal: 100,
        category: 'OTHER',
        lines: [
          {
            resourceId: '00000000-0000-0000-0000-0000000000a1',
            description: 'Item',
            amount: 100,
            gstRate: 0,
          },
        ],
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('Stock item lines') });
    expect(mockBillCreate).not.toHaveBeenCalled();
  });

  it('without lines returns no lines key (regression)', async () => {
    mockBillCreate.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({
        ...args.data,
        id: 'bill-3',
        status: 'PENDING',
        vendorGstin: null,
        dueDate: null,
        tdsRate: 0,
        attachmentUrl: null,
        paidAmount: 0,
        paidAt: null,
        retentionAmount: 0,
        advanceRecoveryAmount: 0,
        workOrderId: null,
        measurementId: null,
        purchaseOrderId: null,
        goodsReceiptId: null,
        isRetentionRelease: false,
        billSnapshot: null,
        project: { id: PROJECT, name: 'STORE' },
      }),
    );

    const result = await createBill(COMPANY, USER, 'OWNER', {
      projectId: PROJECT,
      vendorName: 'Legacy Vendor',
      billDate: new Date('2025-01-01'),
      subtotal: 1000,
      gstAmount: 180,
      category: 'MATERIAL',
    });

    expect(result.lines).toBeUndefined();
    expect(result.subtotal).toBe(1000);
  });
});