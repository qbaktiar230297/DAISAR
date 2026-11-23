import crypto from 'node:crypto';

// Демо-режим: тестовые аккаунты и данные (npm run demo или ARLAN_DEMO=1). По умолчанию — боевой режим с пустой базой.
export const demoMode = () => process.argv.includes('--demo') || process.env.ARLAN_DEMO === '1';

// Код первичной настройки: из ARLAN_SETUP_CODE или случайный (печатается в консоль при запуске).
let code = null;
export function setupCode() {
  if (!code) code = process.env.ARLAN_SETUP_CODE || crypto.randomBytes(4).toString('hex');
  return code;
}
