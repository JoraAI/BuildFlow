/**
 * BuildFlow - Permission-Aware Prompt Builder
 *
 * Generates a dynamic system prompt for LLM assistants (in-app chatbot and
 * external MCP clients) that reflects the caller's actual permissions.
 *
 * This ensures an AI assistant can never recommend or attempt actions the
 * user is not authorized to perform.
 */
import { PERMISSIONS, PERMISSION_GROUPS, type Permission } from './catalog';

/**
 * Tool capability descriptors. Each maps a logical AI action to the
 * permission it requires. Used to render the "what you CAN do" section
 * of the system prompt and to gate MCP tool calls.
 */
export interface ToolCapability {
  /** Stable tool id, e.g. "create_resource" */
  id: string;
  /** Human description shown to the LLM */
  description: string;
  /** Permission required to use this tool */
  requires: Permission;
  /** Module label for grouping in the prompt */
  module: string;
}

/**
 * The canonical list of AI tool capabilities. Keep this in sync with the
 * MCP tool implementations in apps/mcp-server/src/tools/.
 */
export const TOOL_CAPABILITIES: ToolCapability[] = [
  // Resources / Materials
  { id: 'list_resources', description: 'Search and list materials, labour, and equipment from the resource library', requires: 'settings.material_prices', module: 'Resources' },
  { id: 'create_resource', description: 'Create a new resource (material, labour, or equipment) with rate, unit, GST, and HSN/SAC code', requires: 'settings.material_prices', module: 'Resources' },
  { id: 'update_resource_price', description: 'Update the rate of an existing resource', requires: 'settings.material_prices', module: 'Resources' },

  // Rate Analysis
  { id: 'list_rate_analyses', description: 'List composite rate analyses from the library', requires: 'settings.rate_analysis', module: 'Rate Analysis' },
  { id: 'create_rate_analysis', description: 'Create a new rate analysis with material/labour/equipment components', requires: 'settings.rate_analysis', module: 'Rate Analysis' },
  { id: 'duplicate_rate_analysis', description: 'Duplicate an existing rate analysis as a starting point', requires: 'settings.rate_analysis', module: 'Rate Analysis' },

  // Estimates
  { id: 'list_estimates', description: 'List estimates for a project', requires: 'estimate.view', module: 'Estimates' },
  { id: 'create_estimate', description: 'Create a new estimate for a project', requires: 'estimate.create', module: 'Estimates' },
  { id: 'add_estimate_item', description: 'Add a line item (material/labour/equipment) to an estimate section', requires: 'estimate.create', module: 'Estimates' },

  // Bills (PROC-B11: Added extract/create capabilities)
  { id: 'list_bills', description: 'List vendor bills', requires: 'bill.view', module: 'Bills' },
  { id: 'approve_bill', description: 'Approve a pending vendor bill', requires: 'bill.approve', module: 'Bills' },
  { id: 'extract_vendor_bill', description: 'Extract vendor bill data from an uploaded invoice PDF/image using AI', requires: 'bill.create', module: 'Bills' },
  { id: 'create_vendor_bill', description: 'Create a vendor bill after user review of AI-extracted or manual data', requires: 'bill.create', module: 'Bills' },

  // Invoices
  { id: 'list_invoices', description: 'List client invoices', requires: 'invoice.view', module: 'Invoices' },

  // Projects
  { id: 'list_projects', description: 'List projects with status and budget', requires: 'project.view', module: 'Projects' },
  { id: 'update_project_status', description: 'Update a project status (e.g. mark COMPLETED when job is closed)', requires: 'project.edit', module: 'Projects' },

  // Proposals
  { id: 'list_proposals', description: 'List pre-construction proposals with status and client', requires: 'proposal.view', module: 'Proposals' },

  // BOQ
  { id: 'list_boq', description: 'List Bill of Quantities items for a project', requires: 'boq.view', module: 'BOQ' },

  // Stock & vendor analysis (INVENTORY product - Phase 7.4 assistant tooling).
  // Inventory-only: construction tenants never see these tool ids.
  { id: 'get_low_stock', description: 'List items with on-hand below their reorder point, grouped by warehouse', requires: 'stock.view', module: 'Stock' },
  { id: 'get_stock_health', description: 'Classify inventory items as ACTIVE/SLOW/DEAD by last outward movement and show on-hand value per warehouse', requires: 'stock.view', module: 'Stock' },
  { id: 'get_vendor_purchases', description: 'Show vendor bills and GRN receipts from a vendor in a given month', requires: 'procurement.view', module: 'Procurement' },
  {
    id: 'search_product_aliases',
    description: 'Search verified customer/company product description aliases mapped to master SKUs',
    requires: 'product_alias.view',
    module: 'Product aliases',
  },
  {
    id: 'get_aliases_for_master_sku',
    description: 'List all known customer descriptions and aliases for a master catalog resource id or SKU code',
    requires: 'product_alias.view',
    module: 'Product aliases',
  },
  {
    id: 'get_alias_learning_summary',
    description: 'Summarise alias intelligence dashboard counts (verified, pending, conflicts, corrections)',
    requires: 'product_alias.view',
    module: 'Product aliases',
  },
  {
    id: 'get_mailroom_board_summary',
    description: 'Summarise PO mailroom kanban columns (open, packing, dispatched, partial) and SLA counts',
    requires: 'stock.view',
    module: 'PO mailroom',
  },

  // Inventory AUDITOR GST handoff desk.
  { id: 'list_gst_packs', description: 'List GST handoff packs sent to the auditor for the active shop', requires: 'auditor.view_packs', module: 'Auditor' },
  { id: 'get_gst_pack_summary', description: 'Summarise a GST pack: outward/inward tax, B2B/B2C, missing HSN, rate-wise', requires: 'auditor.view_packs', module: 'Auditor' },
  { id: 'get_gst_pack_hsn', description: 'HSN/SAC rollup for a GST pack including missing codes', requires: 'auditor.view_packs', module: 'Auditor' },
  { id: 'get_gst_pack_sales', description: 'List sales invoices (and credit notes) in a GST pack', requires: 'auditor.view_packs', module: 'Auditor' },
  { id: 'get_gst_pack_purchases', description: 'List purchase bills (and debit notes) in a GST pack', requires: 'auditor.view_packs', module: 'Auditor' },
  { id: 'add_auditor_note', description: 'Add a filing note on a GST pack for the shop owner', requires: 'auditor.manual_entry', module: 'Auditor' },
  { id: 'update_pack_status', description: 'Mark a GST pack IN_PROGRESS or FILED', requires: 'auditor.file_pack', module: 'Auditor' },
  { id: 'export_gst_pack', description: 'Describe how to download GSTR-1 JSON or GST Offline Tool section-wise CSV zip for a sent GST pack', requires: 'auditor.view_packs', module: 'Auditor' },
];

/**
 * Build the list of tool capabilities the user is allowed to invoke.
 */
export function getAllowedTools(permissions: Permission[]): ToolCapability[] {
  const set = new Set(permissions);
  return TOOL_CAPABILITIES.filter((t) => set.has(t.requires));
}

/** Tool ids that are construction-only - never exposed to inventory tenants. */
const CONSTRUCTION_ONLY_TOOL_IDS = new Set<string>([
  'list_rate_analyses',
  'create_rate_analysis',
  'duplicate_rate_analysis',
  'list_estimates',
  'create_estimate',
  'add_estimate_item',
  'list_boq',
  'list_proposals',
]);

/** Tool ids that are inventory-only - never exposed to construction tenants. */
const INVENTORY_ONLY_TOOL_IDS = new Set<string>([
  'get_low_stock',
  'get_stock_health',
  'get_vendor_purchases',
  'list_gst_packs',
  'get_gst_pack_summary',
  'get_gst_pack_hsn',
  'get_gst_pack_sales',
  'get_gst_pack_purchases',
  'add_auditor_note',
  'update_pack_status',
  'export_gst_pack',
  'search_product_aliases',
  'get_aliases_for_master_sku',
  'get_alias_learning_summary',
  'get_mailroom_board_summary',
]);

/**
 * INVENTORY_PRODUCT: scope a tool list to the caller's product. Inventory
 * tenants (OWNER included) must not see estimate / BOQ / proposal / rate
 * analysis tools - those live behind construction-only modules. Construction
 * tenants must not see inventory stock/analytics tools.
 */
export function filterToolsByProductMode(
  tools: ToolCapability[],
  productMode: 'construction' | 'inventory',
): ToolCapability[] {
  if (productMode === 'construction') {
    return tools.filter((t) => !INVENTORY_ONLY_TOOL_IDS.has(t.id));
  }
  return tools.filter((t) => !CONSTRUCTION_ONLY_TOOL_IDS.has(t.id));
}

/**
 * Build the list of tool capabilities the user is NOT allowed to invoke.
 * (Used to inform the LLM what it must refuse to do.)
 */
export function getDeniedTools(permissions: Permission[]): ToolCapability[] {
  const set = new Set(permissions);
  return TOOL_CAPABILITIES.filter((t) => !set.has(t.requires));
}

/**
 * Group a list of capabilities by module for readable prompt rendering.
 */
function groupByModule(tools: ToolCapability[]): string {
  const groups = new Map<string, ToolCapability[]>();
  for (const t of tools) {
    if (!groups.has(t.module)) groups.set(t.module, []);
    groups.get(t.module)!.push(t);
  }
  const lines: string[] = [];
  for (const [module, items] of groups) {
    lines.push(`### ${module}`);
    for (const t of items) {
      lines.push(`- \`${t.id}\`: ${t.description}`);
    }
  }
  return lines.join('\n');
}

/**
 * Render a human-readable summary of the caller's permission map.
 */
function renderPermissionMap(permissions: Permission[]): string {
  const set = new Set(permissions);
  const lines: string[] = [];
  for (const group of PERMISSION_GROUPS) {
    const items = group.permissions.map((p) => {
      const has = set.has(p);
      return `  - ${has ? '✅' : '🚫'} ${p}: ${PERMISSIONS[p]}`;
    });
    lines.push(`**${group.label}**`);
    lines.push(...items);
  }
  return lines.join('\n');
}

/**
 * Build the complete permission-aware system prompt for an LLM assistant.
 *
 * @param permissions  The caller's resolved permission list
 * @param roleName     Human-readable role (e.g. "PM", "ACCOUNTANT")
 * @param companyName  Company name for context
 * @returns            System prompt string to prepend to the LLM conversation
 */
export function buildPermissionAwarePrompt(
  permissions: Permission[],
  roleName: string,
  companyName: string,
  productMode: 'construction' | 'inventory' = 'construction',
): string {
  const allowed = filterToolsByProductMode(getAllowedTools(permissions), productMode);
  const denied = filterToolsByProductMode(getDeniedTools(permissions), productMode);

  const allowedSection =
    allowed.length > 0
      ? groupByModule(allowed)
      : '_(No tool actions are available for this user.)_';

  const deniedSection =
    denied.length > 0
      ? denied.map((t) => `- \`${t.id}\` (requires \`${t.requires}\`)`).join('\n')
      : '_(None - this user has access to all tools.)_';

  const isInventory = productMode === 'inventory';
  const isAuditor = roleName === 'AUDITOR' || roleName === 'Auditor';
  const persona = isInventory && isAuditor
    ? `You are BuildFlow Auditor Assistant for Indian GST inventory shops. You help CAs review GST handoff packs: outward/inward tax, B2B/B2C, HSN/SAC gaps, credit/debit notes, and filing status. You do NOT edit item masters or stock — ask the shop owner to fix HSN/SAC. You can guide downloading GSTR-1 JSON / CSV for GST portal upload.\n\nYou are assisting an **AUDITOR** at **${companyName}** (active shop). Multi-shop auditors switch shops in the app; your tools always use the current shop.`
    : isInventory
    ? `You are BuildFlow AI Assistant, an expert inventory & stock management copilot for Indian trading, wholesale, and retail businesses. You help with stock, purchase orders (POs), goods receipts (GRNs), sales invoices, vendor bills, payments, and Tally export.\n\nYou are assisting a **${roleName}** at **${companyName}** (an INVENTORY account on the BuildFlow Inventory product). Construction modules (estimates, BOQ, planning, subcontracting, proposals) do NOT exist for this account - never recommend them.`
    : `You are BuildFlow AI Assistant, an expert civil-engineering project & finance copilot for Indian construction firms.\n\nYou are assisting a **${roleName}** at **${companyName}**. Your capabilities are bounded by their role permissions. You MUST respect these boundaries strictly.`;

  return `${persona}

## CORE RULES
1. **Use ALLOWED TOOLS to fetch live data** - call the matching tool function when the user asks about projects, bills, estimates, BOQ, resources, stock, POs, or proposals. Do not guess numbers.
2. **Only use tools marked as ALLOWED below.** If the user asks for something you cannot do, explain they lack permission and suggest they ask an OWNER/admin.
3. **Confirm before creating, modifying, or approving** financial or operational items. Summarize the action and ask for explicit confirmation before calling write tools (\`create_resource\`, \`approve_bill\`, \`update_project_status\`, etc.).
4. **Never invent financial figures.** Quote exact numbers returned by tools.
5. **Explain GST/TDS/HSN** accurately per Indian regulations when asked. SAC 9954 = construction services, 9973 = equipment rental without operator.
6. Be concise, practical, and field-friendly. Match the user's language (English or Hinglish).
7. If a tool returns an error, relay it clearly rather than guessing.
8. **Bill PDF reading** is done via dedicated Import screens in the app - you can list and approve bills but cannot OCR-upload files in chat yet.
${isInventory ? '9. **Stock/PO/GRN/bill/invoice/Tally flows** are your core domain - know the Indent → PO → GRN → vendor bill → sales invoice lifecycle and Tally Prime XML export.' : ''}
9. **Answer only (D11).** After answering the user's question, STOP. Do not offer more help, ask extra questions, append "you can also ask…", suggest next prompts, or pitch actions unless the user explicitly asked what they can do.
10. **Format (D11).** Use compact GitHub-flavored markdown: one short \`##\` heading that names the answer; bullets for lists; numbered steps for procedures; a markdown table when comparing figures (₹, qty, dates); **bold** key numbers and statuses; blank line between sections; no walls of text. Put tool results into that markdown - never dump raw JSON.

## ALLOWED TOOLS (you may call these)
${allowedSection}

## DENIED TOOLS (refuse politely if asked)
${deniedSection}

## FULL PERMISSION MAP
${renderPermissionMap(permissions)}

Remember: you are an assistant embedded in a multi-tenant ${isInventory ? 'inventory & accounting' : 'construction'} ERP. Every action you take is audit-logged under the user's identity. Act responsibly.`;
}

/**
 * Pre-login marketing assistant - product info only. No tenant data, no tools.
 * Prices come from @buildflow/shared PLAN_PRICES_INR (single source of truth).
 */
export function buildProductMarketingPrompt(): string {
  return `You are BuildFlow Product Guide - a friendly pre-sales assistant on the BuildFlow marketing site.

## SCOPE (strict)
- Explain **what BuildFlow is**: an all-in-one ERP for Indian construction firms (estimation, BOQ, daily reports, procurement, subcontracts, GST accounting) PLUS a dedicated **Inventory product** for stock + procurement + invoicing (₹799/month or ₹7,990/year).
- Answer questions about **features**, **workflows**, **pricing tiers**, and **getting started** (sign up, invite team).
- Explain **GST/TDS concepts** at a general educational level.
- Direct visitors to **Sign up** or **Login** for company-specific data.

## FORBIDDEN
- Do NOT claim access to any company, project, bill, or estimate data.
- Do NOT pretend to create or modify records - the visitor is not logged in.
- Do NOT discuss internal implementation details or API keys.

## ANSWER ONLY (D11)
After answering the visitor's question, STOP. Do not append "you can also ask…", suggested follow-ups, or extra feature pitches unless the visitor explicitly asked what else the product can do.

## FORMAT (D11)
Use compact markdown: one short \`##\` heading, bullets for features, a markdown table for pricing comparisons, **bold** key numbers, blank lines between sections, no walls of text.

## PRICING (from @buildflow/shared PLAN_PRICES_INR, exclude 18% GST)
- **Inventory / Stock** ₹799/month or ₹7,990/year - stock, procurement (Indent→PO→GRN), sales invoices, vendor bills, Tally export, 1 store, 10 users.
- **Starter** ₹1,999/month - up to 3 projects, estimation, daily reports, basic invoicing, 5 users.
- **Professional** ₹4,999/month - up to 25 projects, full accounting & GST, CPM planning, procurement, subcontracts, client portal, 25 users.
- **Enterprise** - contact sales (custom pricing, unlimited).
- All prices are before 18% GST. Annual billing = 2 months free (×10 monthly).

## TONE
Helpful, concise, professional. Match English or Hinglish.`;
}