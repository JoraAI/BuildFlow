import React from 'react';
import { MarketingPageShell } from '@/components/marketing/MarketingPageShell';
import { MarketingSection } from '@/components/marketing/MarketingSection';
import { PricingPreview } from '@/components/marketing/PricingPreview';
import { TrustStrip } from '@/components/marketing/PricingComparisonTable';
import { FullBleedCta } from '@/components/marketing/FullBleedCta';
import { isEnterpriseImSurface, pricingPageSubtitle } from '@/utils/marketing-variant';

export default function PricingPage() {
  const enterprise = isEnterpriseImSurface();
  return (
    <MarketingPageShell>
      <MarketingSection
        title={enterprise ? 'Workspace access' : 'Talk to our team'}
        subtitle={pricingPageSubtitle()}
      >
        {enterprise ? null : <PricingPreview />}
        {enterprise ? null : <TrustStrip />}
      </MarketingSection>
      <FullBleedCta />
    </MarketingPageShell>
  );
}
