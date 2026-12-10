/**
 * Environment variable type declarations for Expo public vars.
 * Avoids pulling in full @types/node into the React Native bundle.
 */
declare const process: {
  env: {
    EXPO_PUBLIC_API_URL?: string;
    /** `construction` | `inventory` on native EAS builds; unset on web. */
    EXPO_PUBLIC_APP_VARIANT?: string;
    /** `1` / `true` → Sree Vijaya enterprise IM public surface (invite-only, no ERP marketing). */
    EXPO_PUBLIC_ENTERPRISE_IM?: string;
    NODE_ENV?: 'development' | 'production' | 'test';
  };
};