/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'dev' on the development site only: shows the dev-only interface details (src/utils/siteMode.ts). */
  readonly VITE_SITE_MODE?: string;
  /** 'mock' (default) uses the in-browser demo data; 'http' loads from VITE_API_BASE_URL. */
  readonly VITE_DATA_SOURCE?: 'mock' | 'http';
  /** Base URL of the AFE API, e.g. https://api.example.com/v1. Only used when VITE_DATA_SOURCE=http. */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
