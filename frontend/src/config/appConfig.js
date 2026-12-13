export const appConfig = Object.freeze({
  apiUrl: import.meta.env.VITE_API_URL || 'http://localhost:4000/api',
});

export function isFeatureEnabled(name) {
  if (name === 'reportExport') return String(import.meta.env.VITE_FEATURE_REPORT_EXPORT || 'false').toLowerCase() === 'true';
  return false;
}
