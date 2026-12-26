/**
 * Filters public marketing content for native product-locked installs.
 * Web (`getAppVariant() === 'web'`) keeps the full dual-product surface.
 * Enterprise IM (`EXPO_PUBLIC_ENTERPRISE_IM`) forces inventory-only + tenant copy.
 */
import { appDisplayName } from '@/constants/app-variant';
import {
  ENTERPRISE_CUSTOMER_NAME,
  effectiveMarketingVariant,
  isEnterpriseImSurface,
} from '@/constants/enterprise-surface';
import {
  HERO_STATS,
  MARKETING_FAQ,
  MARKETING_FEATURES,
  MARKETING_PRICING,
  MARKETING_TESTIMONIALS,
  PRICING_FAQ,
  TRUST_PILLS,
  TRIAL_CTA,
  type PricingTierKey,
} from '@/constants/marketing';

export function showsErpMarketing(): boolean {
  return effectiveMarketingVariant() !== 'inventory';
}

export function showsInventoryMarketing(): boolean {
  return effectiveMarketingVariant() !== 'construction';
}

/** Public /pricing product cards and plan comparison — off until checkout is live. */
export function showsPublicPricingSection(): boolean {
  return false;
}

export { isEnterpriseImSurface };

export function marketingBrandName(): string {
  return appDisplayName();
}

export function landingHeroCopy() {
  if (isEnterpriseImSurface()) {
    return {
      eyebrow: 'Distribution & wholesale',
      titleMobile: 'Stock, sales, and dispatch for your business.',
      titleDesktop: 'Inventory operations for super-distributors.',
      bodyMobile:
        'Multi-warehouse stock, sales orders, delivery runs, inbound customer POs, parties, GST invoices, and Tally.',
      bodyDesktop:
        'Run warehouses, customer orders, partial dispatch across vehicles, WhatsApp and email PO intake, challans, vendor bills, and Tally export.',
    };
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return {
      eyebrow: 'BuildFlow Inventory',
      titleMobile: 'Stock, sales, and GST for your store.',
      titleDesktop: 'Inventory built for trading businesses.',
      bodyMobile:
        'Business profiles, multi-warehouse stock, SO→challan, parties, invoices, bills, and Tally — without construction project tools.',
      bodyDesktop:
        'Retail, wholesale, distribution, trading, materials, and equipment profiles with warehouses, procurement, sales, parties, GST invoices, and Tally.',
    };
  }
  if (v === 'construction') {
    return {
      eyebrow: 'BuildFlow · Construction ERP',
      titleMobile: 'Projects, estimates, and GST accounting.',
      titleDesktop: 'Construction ERP for Indian contractors.',
      bodyMobile:
        'Run projects with estimation, site reports, CPM planning, and GST accounting — built for the field and the office.',
      bodyDesktop:
        'Full construction suite: projects, BOQ & estimation, daily site reports, CPM planning, procurement, and GST accounting.',
    };
  }
  return {
    eyebrow: 'BuildFlow · Construction ERP + Exclusive Inventory',
    titleMobile: 'Construction ERP and exclusive inventory.',
    titleDesktop: 'One platform for sites and stores.',
    bodyMobile:
      'Run projects with GST accounting, or stock with Inventory profiles - retail, wholesale, trading, materials, equipment - plus warehouses, SO→challan, invoices & Tally.',
    bodyDesktop:
      'Construction firms get full ERP and GST accounting. Stock businesses get Inventory with profiles (retail through equipment), multi-warehouse, sales orders & challans, parties, procurement, invoices, bills, and Tally.',
  };
}

export function landingCtaCopy() {
  if (isEnterpriseImSurface()) {
    return {
      title: `Sign in to ${ENTERPRISE_CUSTOMER_NAME}`,
      body: 'Use your company mobile number. New team members need an invite from your administrator.',
    };
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return {
      title: 'Ready for BuildFlow Inventory?',
      body: '14-day free trial for stock businesses. No credit card.',
    };
  }
  if (v === 'construction') {
    return {
      title: 'Ready for Construction ERP?',
      body: '14-day free trial for contractors. No credit card.',
    };
  }
  return {
    title: 'Ready for ERP or exclusive Inventory?',
    body: '14-day free trial for Construction ERP or Inventory (retail through equipment profiles). No credit card.',
  };
}

export function landingFeaturesSection() {
  if (isEnterpriseImSurface()) {
    return {
      title: 'Built for distribution teams',
      subtitle: 'Warehouses, customer orders, dispatch, and GST accounting',
    };
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return {
      title: 'Built for stores and trading desks',
      subtitle: 'Warehouses, sales, parties, and GST accounting for inventory businesses',
    };
  }
  if (v === 'construction') {
    return {
      title: 'Built for construction firms',
      subtitle: 'Projects, estimates, site reports, planning, and GST accounting',
    };
  }
  return {
    title: 'ERP for sites. Inventory for stores.',
    subtitle:
      'Construction project suite plus Inventory with business profiles, warehouses, and GST accounting',
  };
}

export function landingTrustSection() {
  if (isEnterpriseImSurface()) {
    return {
      title: 'Built for the field and the office',
      subtitle: `How teams run operations with ${ENTERPRISE_CUSTOMER_NAME}`,
    };
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return {
      title: 'Trusted by stock businesses',
      subtitle: 'What teams say about BuildFlow Inventory',
    };
  }
  if (v === 'construction') {
    return {
      title: 'Trusted by construction teams',
      subtitle: 'What teams say about BuildFlow',
    };
  }
  return {
    title: 'Trusted across construction and stock',
    subtitle: 'What teams say about BuildFlow',
  };
}

export function pricingPageSubtitle(): string {
  if (isEnterpriseImSurface()) {
    return 'This workspace is provided to your company. Sign in or contact your administrator for access.';
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return 'Connect with our team for BuildFlow Inventory pricing. Free trial is 14 days, no credit card.';
  }
  if (v === 'construction') {
    return 'Connect with our team for Construction ERP pricing. Free trial is 14 days, no credit card.';
  }
  return 'Connect with our team for Construction ERP or Inventory pricing. Free trial is 14 days, no credit card.';
}

export function footerBlurb(): string {
  if (isEnterpriseImSurface()) {
    return 'Stock, distribution, sales orders, dispatch, and GST accounting for your team.';
  }
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return 'Stock, sales, and GST accounting for Indian trading businesses.';
  }
  if (v === 'construction') {
    return 'Construction project planning, estimation, and accounting - built for Indian contractors.';
  }
  return 'Construction ERP and Inventory for Indian contractors and trading businesses.';
}

export function filteredFeatures() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    if (isEnterpriseImSurface()) {
      return [
        {
          icon: 'cube-outline' as const,
          title: 'Stock & warehouses',
          description:
            'Multi-warehouse on-hand, transfers, and counts across your distribution network.',
        },
        {
          icon: 'cart-outline' as const,
          title: 'Orders & dispatch',
          description:
            'Sales orders, delivery runs, partial ship by vehicle, challans, and inbound customer POs.',
        },
        {
          icon: 'cash-outline' as const,
          title: 'GST & Tally',
          description: 'Invoices, vendor bills, GST, and Tally export for finance.',
        },
      ];
    }
    return [
      {
        icon: 'cube-outline' as const,
        title: 'Stock & warehouses',
        description:
          'Multi-warehouse on-hand, transfers, counts, and barcode identify for retail through equipment profiles.',
      },
      {
        icon: 'cart-outline' as const,
        title: 'Sales & procurement',
        description:
          'Quotes, sales orders, challans, Indent→PO→GRN, parties, and price lists without a construction UI.',
      },
      {
        icon: 'cash-outline' as const,
        title: 'GST & Tally',
        description: 'Invoices, vendor bills, GST, and Tally export built for trading desks.',
      },
    ];
  }
  if (v === 'construction') {
    return MARKETING_FEATURES.filter((f) => f.title !== 'Exclusive Inventory').map((f) =>
      f.title === 'GST Accounting'
        ? {
            ...f,
            description: 'Invoices, bills, GST, and TDS for construction finance.',
          }
        : f,
    );
  }
  return MARKETING_FEATURES;
}

export function filteredTestimonials() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return MARKETING_TESTIMONIALS.filter((t) => /inventory|stock|store|materials/i.test(t.quote + t.role));
  }
  if (v === 'construction') {
    return MARKETING_TESTIMONIALS.filter((t) => !/inventory|stock|store|materials/i.test(t.quote));
  }
  return MARKETING_TESTIMONIALS;
}

export function filteredPricingPlans() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return MARKETING_PRICING.filter((p) => p.name === 'Inventory');
  }
  if (v === 'construction') {
    return MARKETING_PRICING.filter((p) => p.name !== 'Inventory');
  }
  return MARKETING_PRICING;
}

export function filteredHeroStats() {
  const v = effectiveMarketingVariant();
  if (isEnterpriseImSurface()) {
    return [
      { value: 'SO', label: 'Sales orders' },
      { value: 'DC', label: 'Challans & dispatch' },
      { value: 'GST', label: 'Invoices & Tally' },
    ];
  }
  if (v === 'web') return HERO_STATS;
  return HERO_STATS.filter((s) => s.label !== 'Two products').concat(
    v === 'inventory'
      ? [{ value: 'Profiles', label: 'Retail → equipment' }]
      : [{ value: 'Sites', label: 'Projects & BOQ' }],
  );
}

export function filteredTrustPills() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return TRUST_PILLS.filter((p) => !/BOQ|Daily reports/i.test(p));
  }
  if (v === 'construction') {
    return TRUST_PILLS.filter((p) => !/Inventory profiles/i.test(p));
  }
  return TRUST_PILLS;
}

export function filteredMarketingFaq() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return MARKETING_FAQ.filter(
      (item) => !/difference between Construction ERP and Inventory/i.test(item.q),
    ).map((item) => {
      if (/How much does BuildFlow cost/i.test(item.q)) {
        return {
          ...item,
          a: 'Connect with our team on Talk to sales for Inventory pricing. Includes a 14-day free trial. Quoted prices are ex-GST.',
        };
      }
      if (/Who can sign up/i.test(item.q)) {
        return {
          ...item,
          a: 'Company owners start an Inventory free trial. Team members join via an invite link from their company owner.',
        };
      }
      if (/both products/i.test(item.a)) {
        return { ...item, a: item.a.replace('both products', 'Inventory') };
      }
      return item;
    });
  }
  if (v === 'construction') {
    return MARKETING_FAQ.filter(
      (item) =>
        !/inventory \/ trading businesses sign up/i.test(item.q) &&
        !/difference between Construction ERP and Inventory/i.test(item.q),
    ).map((item) => {
      if (/How much does BuildFlow cost/i.test(item.q)) {
        return {
          ...item,
          a: 'Connect with our team on Talk to sales for Construction ERP pricing. Includes a 14-day free trial. Quoted prices are ex-GST.',
        };
      }
      if (/Who can sign up/i.test(item.q)) {
        return {
          ...item,
          a: 'Company owners start a Construction ERP free trial. Team members join via an invite link from their company owner.',
        };
      }
      if (/both products/i.test(item.a)) {
        return { ...item, a: item.a.replace('both products', 'Construction ERP') };
      }
      return item;
    });
  }
  return MARKETING_FAQ;
}

export function filteredPricingFaq() {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return PRICING_FAQ.map((item) => {
      if (/free trial/i.test(item.q)) {
        return { ...item, a: 'Yes. BuildFlow Inventory includes a 14-day free trial with full access.' };
      }
      if (/change plans/i.test(item.q)) {
        return {
          ...item,
          a: 'Talk to our team if you need help with billing or switching products.',
        };
      }
      if (/get pricing/i.test(item.q)) {
        return {
          ...item,
          a: 'Connect with our team from Talk to sales for Inventory pricing. Prices are before 18% GST.',
        };
      }
      return item;
    });
  }
  if (v === 'construction') {
    return PRICING_FAQ.map((item) => {
      if (/free trial/i.test(item.q)) {
        return {
          ...item,
          a: 'Yes. Construction ERP includes a 14-day free trial with full access to product features.',
        };
      }
      if (/change plans/i.test(item.q)) {
        return {
          ...item,
          a: 'Talk to our team when you are ready to upgrade, extend, or adjust your Construction ERP plan.',
        };
      }
      if (/get pricing/i.test(item.q)) {
        return {
          ...item,
          a: 'Connect with our team from Talk to sales for Construction ERP pricing. Prices are before 18% GST.',
        };
      }
      return item;
    });
  }
  return PRICING_FAQ;
}

export function comparisonColumns(): {
  keys: PricingTierKey[];
  headers: string[];
} {
  const v = effectiveMarketingVariant();
  if (v === 'inventory') {
    return { keys: ['inventory'], headers: ['Inventory'] };
  }
  if (v === 'construction') {
    return {
      keys: ['starter', 'professional', 'enterprise'],
      headers: ['Starter', 'Professional', 'Enterprise'],
    };
  }
  return {
    keys: ['inventory', 'starter', 'professional', 'enterprise'],
    headers: ['Inventory', 'Starter', 'Professional', 'Enterprise'],
  };
}

export function visibleTrialCtas() {
  if (isEnterpriseImSurface()) return [];
  const items: Array<(typeof TRIAL_CTA)['erp' | 'inventory']> = [];
  if (showsErpMarketing()) items.push(TRIAL_CTA.erp);
  if (showsInventoryMarketing()) items.push(TRIAL_CTA.inventory);
  return items;
}
