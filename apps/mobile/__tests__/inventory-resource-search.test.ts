import { matchesInventoryResourceSearch } from '@/utils/inventory-filters';

describe('matchesInventoryResourceSearch', () => {
  const astralAccessory = {
    name: 'Astral accessory · M052402701LH',
    genericName: 'Astral accessory',
    sku: 'M052402701LH',
    itemCode: 'M052402701LH',
    category: 'Pipes',
    brandOrSpec: 'Astral · Price list 26.06.2026',
  };

  it('does not match category-only "pipe" substring on accessory names', () => {
    expect(matchesInventoryResourceSearch(astralAccessory, 'pipe')).toBe(false);
  });

  it('matches SKU and name tokens', () => {
    expect(matchesInventoryResourceSearch(astralAccessory, 'M052402701')).toBe(true);
    expect(matchesInventoryResourceSearch(astralAccessory, 'astral')).toBe(true);
  });

  it('allows category search for longer queries', () => {
    expect(matchesInventoryResourceSearch(astralAccessory, 'pipes')).toBe(true);
  });
});