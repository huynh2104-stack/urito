export interface BrandPreset {
  id: string;
  hex: string;
  labelKey: string;
}

export const BRAND_PRESETS: BrandPreset[] = [
  { id: 'cobalt', hex: '#1d4ed8', labelKey: 'brand.presetCobalt' },
  { id: 'matcha', hex: '#0f766e', labelKey: 'brand.presetMatcha' },
  { id: 'terracotta', hex: '#c2410c', labelKey: 'brand.presetTerracotta' },
  { id: 'indigo', hex: '#4338ca', labelKey: 'brand.presetIndigo' },
  { id: 'sumi', hex: '#334155', labelKey: 'brand.presetSumi' },
  { id: 'sakura', hex: '#be185d', labelKey: 'brand.presetSakura' },
  { id: 'amber', hex: '#b45309', labelKey: 'brand.presetAmber' },
];
