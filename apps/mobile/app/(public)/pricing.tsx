import React from 'react';
import { MarketingPageShell } from '@/components/marketing/MarketingPageShell';
import { MarketingSection } from '@/components/marketing/MarketingSection';
import { PricingPreview } from '@/components/marketing/PricingPreview';
import { TrustStrip } from '@/components/marketing/PricingComparisonTable';
import { FullBleedCta } from '@/components/marketing/FullBleedCta';
import {
  isEnterpriseImSurface,
  pricingPageSubtitle,
  showsPublicPricingSection,
} from '@/utils/marketing-variant';

export default function PricingPage() {
  const enterprise = isEnterpriseImSurface();
  const showPricing = showsPublicPricingSection();
  return (
    <MarketingPageShell>
      <MarketingSection
        title={enterprise ? 'Workspace access' : 'Talk to our team'}
        subtitle={pricingPageSubtitle()}
      >
        {showPricing ? <PricingPreview /> : null}
        {showPricing ? <TrustStrip /> : null}
      </MarketingSection>
      <FullBleedCta />
    </MarketingPageShell>
  );
}
