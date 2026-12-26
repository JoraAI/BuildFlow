/**
 * Customer + company alias persistence, promotion, and isolation (requires buildflow_test + IM migrations).
 */
import { randomUUID } from 'crypto';
import { prisma } from '../../lib/prisma';
import { registerInventoryAndLogin } from './test-helpers';
import {
  filterLinesForAliasLearning,
  loadInboundCatalogAliasMaps,
  recordInboundAliasReuseBatch,
  upsertInboundCatalogAliasesFromLines,
} from '../../services/inbound-catalog-alias.service';
import { matchLineToCatalogTopK, buildCatalogMatchIndex, normalizeKey } from '../../services/inbound-catalog-match';
import type { InboundOrderLine } from '@buildflow/shared';
import {
  approveCompanyAlias,
  promoteCustomerAliasToCompany,
} from '../../services/product-alias-intelligence.service';

async function aliasSchemaReady(): Promise<boolean> {
  try {
    await prisma.inboundCatalogAlias.findFirst({ select: { id: true } });
    return true;
  } catch {
    return false;
  }
}

function poLine(description: string, resourceId: string, customerId?: string): InboundOrderLine {
  return {
    description,
    quantity: 1,
    resourceId,
    mappingVerified: true,
    keep: true,
  };
}

describe('inbound catalog alias integration', () => {
  let ready = false;

  beforeAll(async () => {
    ready = await aliasSchemaReady();
  });

  it('learns customer-scoped aliases and auto-promotes after two customers agree', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Learn ${randomUUID().slice(0, 6)}`,
    });

    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'MS Pipe 40mm',
        sku: 'MS40',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 100,
        gstRate: 18,
      },
    });

    const customerA = await prisma.customer.create({
      data: { companyId, name: 'Customer A', phone: `91${String(Date.now()).slice(-9)}` },
    });
    const customerB = await prisma.customer.create({
      data: {
        companyId,
        name: 'Customer B',
        phone: `92${String(Date.now()).slice(-9)}`,
      },
    });

    const descHeavy = 'MS Pipe Heavy 40mm';
    const descLoose = 'MS PIPE 40 MM';
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(descHeavy, resource.id)], {
      customerId: customerA.id,
      userId,
      learnMode: 'ACCEPT',
    });
    await upsertInboundCatalogAliasesFromLines(
      companyId,
      [poLine(descLoose, resource.id)],
      {
        customerId: customerA.id,
        userId,
        learnMode: 'ACCEPT',
      },
    );
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(descHeavy, resource.id)], {
      customerId: customerB.id,
      userId,
      learnMode: 'ACCEPT',
    });

    const lookupA = await loadInboundCatalogAliasMaps(companyId, customerA.id);
    const catalog = [
      {
        id: resource.id,
        name: resource.name,
        sku: resource.sku,
        itemCode: null,
        barcode: null,
        unit: resource.unit,
        rate: resource.rate,
        gstRate: resource.gstRate,
      },
    ];
    const index = buildCatalogMatchIndex(catalog);
    const matchA = matchLineToCatalogTopK(
      { description: descLoose, sku: null },
      catalog,
      lookupA,
      customerA.id,
      { index },
    );
    expect(matchA.resourceId).toBe(resource.id);
    expect(matchA.matchMethod).toBe('CUSTOMER_ALIAS');

    const pendingCompany = await prisma.inboundCatalogAlias.findFirst({
      where: {
        companyId,
        customerScopeKey: 'COMPANY',
        normalizedKey: normalizeKey(descHeavy),
        status: 'PENDING_REVIEW',
      },
    });
    expect(pendingCompany?.resourceId).toBe(resource.id);

    const customerC = await prisma.customer.create({
      data: {
        companyId,
        name: 'Customer C',
        phone: `93${String(Date.now()).slice(-9)}`,
      },
    });

    let lookupC = await loadInboundCatalogAliasMaps(companyId, customerC.id);
    const beforeApprove = matchLineToCatalogTopK(
      { description: descHeavy, sku: null },
      catalog,
      lookupC,
      customerC.id,
      { index },
    );
    expect(beforeApprove.matchMethod).not.toBe('COMPANY_ALIAS');

    await approveCompanyAlias(companyId, userId, pendingCompany!.id);
    lookupC = await loadInboundCatalogAliasMaps(companyId, customerC.id);
    const afterApprove = matchLineToCatalogTopK(
      { description: descHeavy, sku: null },
      catalog,
      lookupC,
      customerC.id,
      { index },
    );
    expect(afterApprove.resourceId).toBe(resource.id);
    expect(afterApprove.matchMethod).toBe('COMPANY_ALIAS');

    await prisma.inboundCatalogAliasEvent.deleteMany({ where: { companyId } });
    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('auto-promotes when customers agree via fuzzy-equivalent descriptions and keeps all customer rows', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Fuzzy ${randomUUID().slice(0, 6)}`,
    });

    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'MS Pipe 40mm',
        sku: 'MSFZ',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 50,
        gstRate: 18,
      },
    });
    const c1 = await prisma.customer.create({
      data: { companyId, name: 'FZ1', phone: `88${String(Date.now()).slice(-9)}` },
    });
    const c2 = await prisma.customer.create({
      data: { companyId, name: 'FZ2', phone: `89${String(Date.now()).slice(-9)}` },
    });

    const descHeavy = 'MS Pipe Heavy 40mm';
    const descLoose = 'MS PIPE 40 MM';
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(descHeavy, resource.id)], {
      customerId: c1.id,
      userId,
      learnMode: 'ACCEPT',
    });
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(descLoose, resource.id)], {
      customerId: c2.id,
      userId,
      learnMode: 'ACCEPT',
    });

    const customerRows = await prisma.inboundCatalogAlias.count({
      where: { companyId, scope: 'CUSTOMER', status: 'ACTIVE' },
    });
    expect(customerRows).toBe(2);

    const pendingCompany = await prisma.inboundCatalogAlias.findFirst({
      where: { companyId, scope: 'COMPANY', status: 'PENDING_REVIEW' },
    });
    expect(pendingCompany?.resourceId).toBe(resource.id);

    const promoteEvent = await prisma.inboundCatalogAliasEvent.findFirst({
      where: { companyId, eventType: 'PROMOTED_COMPANY', aliasId: pendingCompany!.id },
    });
    const payload = promoteEvent?.payload as { linkedCustomerAliasIds?: string[] } | null;
    expect(payload?.linkedCustomerAliasIds?.length).toBe(2);

    await prisma.inboundCatalogAliasEvent.deleteMany({ where: { companyId } });
    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('does not promote when customers map same description to different resources', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Conflict ${randomUUID().slice(0, 6)}`,
    });

    const resX = await prisma.resource.create({
      data: {
        companyId,
        name: 'Item X',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 10,
        gstRate: 18,
      },
    });
    const resY = await prisma.resource.create({
      data: {
        companyId,
        name: 'Item Y',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 10,
        gstRate: 18,
      },
    });
    const cust1 = await prisma.customer.create({
      data: { companyId, name: 'C1', phone: `94${String(Date.now()).slice(-9)}` },
    });
    const cust2 = await prisma.customer.create({
      data: { companyId, name: 'C2', phone: `95${String(Date.now()).slice(-9)}` },
    });

    const sharedDesc = 'Shared wording only';
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(sharedDesc, resX.id)], {
      customerId: cust1.id,
      userId,
      learnMode: 'ACCEPT',
    });
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(sharedDesc, resY.id)], {
      customerId: cust2.id,
      userId,
      learnMode: 'ACCEPT',
    });

    const companyAlias = await prisma.inboundCatalogAlias.findFirst({
      where: { companyId, customerScopeKey: 'COMPANY', normalizedKey: normalizeKey(sharedDesc) },
    });
    expect(companyAlias).toBeNull();

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('ignores non-ACTIVE company aliases in automatic matching', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Pending ${randomUUID().slice(0, 6)}`,
    });

    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'Pending Widget',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });

    const desc = 'pending only phrase';
    await prisma.inboundCatalogAlias.create({
      data: {
        companyId,
        customerScopeKey: 'COMPANY',
        scope: 'COMPANY',
        status: 'PENDING_REVIEW',
        normalizedKey: normalizeKey(desc),
        displayDescription: desc,
        resourceId: resource.id,
        source: 'ADMIN_UI',
        createdByUserId: userId,
        updatedByUserId: userId,
      },
    });

    const lookup = await loadInboundCatalogAliasMaps(companyId, null);
    const catalog = [
      {
        id: resource.id,
        name: resource.name,
        sku: null,
        itemCode: null,
        barcode: null,
        unit: resource.unit,
        rate: resource.rate,
        gstRate: resource.gstRate,
      },
    ];
    const m = matchLineToCatalogTopK(
      { description: desc, sku: null },
      catalog,
      lookup,
      null,
      { index: buildCatalogMatchIndex(catalog) },
    );
    expect(m.matchMethod).not.toBe('COMPANY_ALIAS');

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('skips learning invalid resource ids', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Invalid ${randomUUID().slice(0, 6)}`,
    });

    const customer = await prisma.customer.create({
      data: { companyId, name: 'C', phone: `98${String(Date.now()).slice(-9)}` },
    });

    await upsertInboundCatalogAliasesFromLines(
      companyId,
      [
        {
          description: 'orphan line',
          quantity: 1,
          resourceId: randomUUID(),
          mappingVerified: true,
          keep: true,
        },
      ],
      { customerId: customer.id, userId, learnMode: 'ACCEPT' },
    );

    const count = await prisma.inboundCatalogAlias.count({
      where: { companyId, customerScopeKey: customer.id },
    });
    expect(count).toBe(0);

    await prisma.customer.deleteMany({ where: { companyId } });
  });

  it('increments usage via batched alias reuse telemetry', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Reuse ${randomUUID().slice(0, 6)}`,
    });

    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'Reuse SKU',
        sku: 'R1',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });
    const customer = await prisma.customer.create({
      data: { companyId, name: 'R', phone: `99${String(Date.now()).slice(-9)}` },
    });

    await upsertInboundCatalogAliasesFromLines(
      companyId,
      [poLine('reuse me', resource.id)],
      { customerId: customer.id, userId, learnMode: 'ACCEPT' },
    );
    const row = await prisma.inboundCatalogAlias.findFirstOrThrow({
      where: { companyId, customerScopeKey: customer.id },
    });
    const before = row.usageCount;
    await recordInboundAliasReuseBatch(companyId, [row.id, row.id]);
    const after = await prisma.inboundCatalogAlias.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.usageCount).toBe(before + 1);
    const reusedEvents = await prisma.inboundCatalogAliasEvent.count({
      where: { companyId, aliasId: row.id, eventType: 'REUSED' },
    });
    expect(reusedEvents).toBe(1);

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('idempotent accept does not duplicate company promotion events', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Idempotent ${randomUUID().slice(0, 6)}`,
    });

    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'Widget Z',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 5,
        gstRate: 18,
      },
    });
    const c1 = await prisma.customer.create({
      data: { companyId, name: 'I1', phone: `96${String(Date.now()).slice(-9)}` },
    });
    const c2 = await prisma.customer.create({
      data: { companyId, name: 'I2', phone: `97${String(Date.now()).slice(-9)}` },
    });
    const desc = 'Widget alias phrase';
    const lines = [poLine(desc, resource.id)];
    await upsertInboundCatalogAliasesFromLines(companyId, lines, {
      customerId: c1.id,
      userId,
      learnMode: 'ACCEPT',
    });
    await upsertInboundCatalogAliasesFromLines(companyId, lines, {
      customerId: c2.id,
      userId,
      learnMode: 'ACCEPT',
    });
    const promotions = await prisma.inboundCatalogAliasEvent.count({
      where: { companyId, eventType: 'PROMOTED_COMPANY' },
    });
    await upsertInboundCatalogAliasesFromLines(companyId, lines, {
      customerId: c2.id,
      userId,
      learnMode: 'ACCEPT',
    });
    const promotionsAfter = await prisma.inboundCatalogAliasEvent.count({
      where: { companyId, eventType: 'PROMOTED_COMPANY' },
    });
    expect(promotionsAfter).toBe(promotions);

    await prisma.inboundCatalogAliasEvent.deleteMany({ where: { companyId } });
    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('ACCEPT skips untouched fuzzy-only lines for learning', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Fuzzy Learn ${randomUUID().slice(0, 6)}`,
    });
    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'Suggest Me',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });
    const customer = await prisma.customer.create({
      data: { companyId, name: 'FL', phone: `87${String(Date.now()).slice(-9)}` },
    });
    const fuzzyLine: InboundOrderLine = {
      description: 'Only fuzzy suggestion',
      quantity: 1,
      resourceId: resource.id,
      keep: true,
      mappingVerified: false,
      matchMethod: 'FUZZY',
    };
    const accepted = filterLinesForAliasLearning([fuzzyLine], 'ACCEPT');
    expect(accepted).toHaveLength(0);
    await upsertInboundCatalogAliasesFromLines(companyId, [fuzzyLine], {
      customerId: customer.id,
      userId,
      learnMode: 'ACCEPT',
    });
    const n = await prisma.inboundCatalogAlias.count({ where: { companyId } });
    expect(n).toBe(0);

    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('re-promoting does not downgrade an active company alias', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Promote ${randomUUID().slice(0, 6)}`,
    });
    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'Promoted SKU',
        sku: 'P1',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 10,
        gstRate: 18,
      },
    });
    const customer = await prisma.customer.create({
      data: { companyId, name: 'P', phone: `86${String(Date.now()).slice(-9)}` },
    });
    const desc = 'Company promoted phrase';
    const lines = [poLine(desc, resource.id)];
    await upsertInboundCatalogAliasesFromLines(companyId, lines, {
      customerId: customer.id,
      userId,
      learnMode: 'ACCEPT',
    });
    const customerAlias = await prisma.inboundCatalogAlias.findFirstOrThrow({
      where: { companyId, scope: 'CUSTOMER' },
    });
    const pending = await promoteCustomerAliasToCompany(companyId, userId, customerAlias.id);
    await approveCompanyAlias(companyId, userId, pending.id);
    const promoEventsBefore = await prisma.inboundCatalogAliasEvent.count({
      where: { companyId, eventType: 'PROMOTED_COMPANY' },
    });
    const again = await promoteCustomerAliasToCompany(companyId, userId, customerAlias.id);
    expect(again.status).toBe('ACTIVE');
    const promoEventsAfter = await prisma.inboundCatalogAliasEvent.count({
      where: { companyId, eventType: 'PROMOTED_COMPANY' },
    });
    expect(promoEventsAfter).toBe(promoEventsBefore);

    await prisma.inboundCatalogAliasEvent.deleteMany({ where: { companyId } });
    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('treats colliding description variants from distinct company aliases as ambiguous', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Var ${randomUUID().slice(0, 6)}`,
    });
    const resA = await prisma.resource.create({
      data: {
        companyId,
        name: 'Pipe A',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });
    const resB = await prisma.resource.create({
      data: {
        companyId,
        name: 'Pipe B',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 2,
        gstRate: 18,
      },
    });
    const sharedDisplay = 'MS PIPE 40 MM';
    await prisma.inboundCatalogAlias.create({
      data: {
        companyId,
        customerScopeKey: 'COMPANY',
        scope: 'COMPANY',
        status: 'ACTIVE',
        normalizedKey: normalizeKey('ms pipe variant collision row a'),
        displayDescription: sharedDisplay,
        resourceId: resA.id,
        source: 'MANUAL',
        createdByUserId: userId,
        updatedByUserId: userId,
      },
    });
    await prisma.inboundCatalogAlias.create({
      data: {
        companyId,
        customerScopeKey: 'COMPANY',
        scope: 'COMPANY',
        status: 'ACTIVE',
        normalizedKey: normalizeKey('ms pipe variant collision row b'),
        displayDescription: sharedDisplay,
        resourceId: resB.id,
        source: 'MANUAL',
        createdByUserId: userId,
        updatedByUserId: userId,
      },
    });

    const lookup = await loadInboundCatalogAliasMaps(companyId, null);
    const catalog = [
      {
        id: resA.id,
        name: resA.name,
        sku: null,
        itemCode: null,
        barcode: null,
        unit: resA.unit,
        rate: resA.rate,
        gstRate: resA.gstRate,
      },
      {
        id: resB.id,
        name: resB.name,
        sku: null,
        itemCode: null,
        barcode: null,
        unit: resB.unit,
        rate: resB.rate,
        gstRate: resB.gstRate,
      },
    ];
    const m = matchLineToCatalogTopK(
      { description: sharedDisplay, sku: null },
      catalog,
      lookup,
      null,
      { index: buildCatalogMatchIndex(catalog) },
    );
    expect(m.resourceId).toBeNull();
    expect(m.unmatchedReason).toMatch(/Ambiguous alias/i);

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('loads isolated spec snapshots for customer vs company rows sharing description', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Snap ${randomUUID().slice(0, 6)}`,
    });
    const resource = await prisma.resource.create({
      data: {
        companyId,
        name: 'TMT Bar',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });
    const customer = await prisma.customer.create({
      data: { companyId, name: 'Snap', phone: `85${String(Date.now()).slice(-9)}` },
    });
    const shared = 'TMT Bar same words';
    await prisma.inboundCatalogAlias.create({
      data: {
        companyId,
        customerScopeKey: 'COMPANY',
        scope: 'COMPANY',
        status: 'ACTIVE',
        normalizedKey: normalizeKey(shared),
        displayDescription: `${shared} Grade 43`,
        resourceId: resource.id,
        specSnapshot: { grade: '53' },
        source: 'MANUAL',
        createdByUserId: userId,
        updatedByUserId: userId,
      },
    });
    await prisma.inboundCatalogAlias.create({
      data: {
        companyId,
        customerScopeKey: customer.id,
        customerId: customer.id,
        scope: 'CUSTOMER',
        status: 'ACTIVE',
        normalizedKey: normalizeKey(shared),
        displayDescription: `${shared} Grade 43`,
        resourceId: resource.id,
        specSnapshot: { grade: '43' },
        source: 'MANUAL',
        createdByUserId: userId,
        updatedByUserId: userId,
      },
    });

    const lookup = await loadInboundCatalogAliasMaps(companyId, customer.id);
    const catalog = [
      {
        id: resource.id,
        name: resource.name,
        sku: null,
        itemCode: null,
        barcode: null,
        unit: resource.unit,
        rate: resource.rate,
        gstRate: resource.gstRate,
      },
    ];
    const index = buildCatalogMatchIndex(catalog);
    const customerMatch = matchLineToCatalogTopK(
      { description: `${shared} Grade 43`, sku: null },
      catalog,
      lookup,
      customer.id,
      { index },
    );
    expect(customerMatch.resourceId).toBe(resource.id);

    const companyLookup = await loadInboundCatalogAliasMaps(companyId, null);
    const blocked = matchLineToCatalogTopK(
      { description: `${shared} Grade 43`, sku: null },
      catalog,
      companyLookup,
      null,
      { index },
    );
    expect(blocked.resourceId).toBeNull();
    expect(blocked.specConflict).toBe(true);

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });

  it('does not overwrite MANUAL aliases on unverified PATCH or ACCEPT', async () => {
    if (!ready) return;

    const { companyId, userId } = await registerInventoryAndLogin({
      suffix: String(Date.now()).slice(-8),
      companyName: `Alias Manual ${randomUUID().slice(0, 6)}`,
    });
    const resourceA = await prisma.resource.create({
      data: {
        companyId,
        name: 'Verified Item A',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 1,
        gstRate: 18,
      },
    });
    const resourceB = await prisma.resource.create({
      data: {
        companyId,
        name: 'Verified Item B',
        type: 'MATERIAL',
        unit: 'nos',
        rate: 2,
        gstRate: 18,
      },
    });
    const customer = await prisma.customer.create({
      data: { companyId, name: 'Man', phone: `84${String(Date.now()).slice(-9)}` },
    });
    const desc = 'Human verified alias phrase';
    await upsertInboundCatalogAliasesFromLines(companyId, [poLine(desc, resourceA.id)], {
      customerId: customer.id,
      userId,
      learnMode: 'ACCEPT',
    });
    const manual = await prisma.inboundCatalogAlias.findFirstOrThrow({
      where: { companyId, customerScopeKey: customer.id },
    });
    expect(manual.source).toBe('MANUAL');

    await upsertInboundCatalogAliasesFromLines(
      companyId,
      [
        {
          description: desc,
          quantity: 1,
          resourceId: resourceB.id,
          keep: true,
          mappingVerified: false,
          matchMethod: 'CUSTOMER_ALIAS',
        },
      ],
      { customerId: customer.id, userId, learnMode: 'ACCEPT' },
    );
    await upsertInboundCatalogAliasesFromLines(
      companyId,
      [
        {
          description: desc,
          quantity: 1,
          resourceId: resourceB.id,
          keep: true,
          mappingVerified: false,
        },
      ],
      {
        customerId: customer.id,
        userId,
        learnMode: 'PATCH',
        catalogResources: [
          {
            id: resourceB.id,
            name: resourceB.name,
            sku: null,
            itemCode: null,
            barcode: null,
            unit: 'nos',
            rate: 2 as never,
            gstRate: 18 as never,
          },
        ],
      },
    );

    const after = await prisma.inboundCatalogAlias.findUniqueOrThrow({ where: { id: manual.id } });
    expect(after.resourceId).toBe(resourceA.id);
    expect(after.source).toBe('MANUAL');

    await prisma.inboundCatalogAlias.deleteMany({ where: { companyId } });
    await prisma.customer.deleteMany({ where: { companyId } });
    await prisma.resource.deleteMany({ where: { companyId } });
  });
});