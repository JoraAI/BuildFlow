import { Platform } from 'react-native';

/** Frosted glass surface for mobile mailroom drag UI (web blur + native fallback). */
export function mailroomGlassSurface(strength: 'soft' | 'firm' = 'soft') {
  const alpha = strength === 'firm' ? 0.78 : 0.62;
  if (Platform.OS === 'web') {
    return {
      backgroundColor: `rgba(255, 255, 255, ${alpha})`,
      backdropFilter: 'saturate(190%) blur(24px)',
      WebkitBackdropFilter: 'saturate(190%) blur(24px)',
      borderColor: 'rgba(255, 255, 255, 0.72)',
      borderWidth: 1,
    } as object;
  }
  return {
    backgroundColor: `rgba(255, 255, 255, ${Math.min(alpha + 0.22, 0.94)})`,
    borderColor: 'rgba(255, 255, 255, 0.85)',
    borderWidth: 1,
  };
}