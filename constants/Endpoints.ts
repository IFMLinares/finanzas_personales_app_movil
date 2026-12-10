/**
 * Centralización de todas las rutas de la API del backend.
 * Facilita el mantenimiento y evita errores tipográficos.
 */
export const ENDPOINTS = {
  AUTH: {
    LOGIN: '/auth/login/',
    REGISTER: '/auth/register/',
    LOGOUT: '/auth/logout/',
    REFRESH: '/auth/refresh/',
    ME: '/auth/me/',
  },
  FINANCE: {
    DASHBOARD_SUMMARY: '/finance/dashboard/summary/',
    ACCOUNTS: '/finance/accounts/',
    CATEGORIES: '/finance/categories/',
    CURRENCIES: '/finance/currencies/',
  },
  TRANSACTIONS: {
    BASE: '/transactions/',
    PLANS: '/transactions/plans/',
  },
  AUTOMATION: {
    RECURRING_EXPENSES: '/automation/recurring/',
  },
  BANK_IMPORT: {
    BANCAMIGA_PREVIEW: (accountId: string | number) => `/bank-import/accounts/${accountId}/bancamiga/preview/`,
  },
  BINANCE: {
    CONNECTION: (accountId: string | number) => `/binance/accounts/${accountId}/connection/`,
    VERIFY: (accountId: string | number) => `/binance/accounts/${accountId}/connection/verify/`,
    SYNC_ACCOUNTS: '/binance/sync/accounts/',
    SYNC_SETTINGS: (accountId: string | number) => `/binance/accounts/${accountId}/sync/settings/`,
    SYNC_PREVIEW: (accountId: string | number) => `/binance/accounts/${accountId}/sync/preview/`,
    SYNC_CONFIRM: (accountId: string | number) => `/binance/accounts/${accountId}/sync/confirm/`,
    SYNC_CANDIDATES: (accountId: string, eventId: string) => `/binance/accounts/${accountId}/sync/events/${eventId}/candidates/`,
    SYNC_ASSOCIATION: (accountId: string, eventId: string) => `/binance/accounts/${accountId}/sync/events/${eventId}/association/`,
  },
};

export default ENDPOINTS;
