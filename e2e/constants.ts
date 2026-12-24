export const E2E_APP_PORT = 3100;
export const E2E_APP_URL = `http://localhost:${E2E_APP_PORT}`;

export const E2E_DB_PORT = 55440;
export const E2E_DB_NAME = "paysplit_e2e";
export const E2E_DB_URL = `postgres://postgres:postgres@127.0.0.1:${E2E_DB_PORT}/${E2E_DB_NAME}`;

export const E2E_PROVIDER_PORT = 4600;
export const E2E_CONTROL_URL = `http://127.0.0.1:${E2E_PROVIDER_PORT}`;

export const E2E_SMTP_PORT = 2526;
export const E2E_WEBHOOK_SECRET = "e2e-hepaid-webhook-secret";
export const E2E_CRON_SECRET = "e2e-cron-secret-0123456789";
export const E2E_PASSWORD = "Password123!";
