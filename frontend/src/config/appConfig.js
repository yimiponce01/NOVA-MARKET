export const appConfig = Object.freeze({
  apiUrl: import.meta.env.VITE_API_URL || 'http://localhost:4000/api',
  features: Object.freeze({
    reportExport: String(import.meta.env.VITE_FEATURE_REPORT_EXPORT || 'false').toLowerCase() === 'true',
  }),
});
