import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
const fleetSpecs = /(?:veiculo-chamado|vehicles|vehicle-history)\.spec\.ts/;
const maintenanceSpecs = /os-manutencao\.spec\.ts/;
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  reporter: 'list',
  use: {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    launchOptions: existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
      ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' }
      : {},
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'app',
      testIgnore: [/novidades\.spec\.ts/, fleetSpecs, maintenanceSpecs],
      use: { baseURL: 'http://localhost:3100' },
    },
    {
      name: 'novidades',
      testMatch: /novidades\.spec\.ts/,
      use: { baseURL: 'http://localhost:3101' },
    },
    { name: 'frota', testMatch: fleetSpecs, use: { baseURL: 'http://localhost:3102' } },
    {
      name: 'os-manutencao',
      testMatch: maintenanceSpecs,
      use: { baseURL: 'http://localhost:3103' },
    },
  ],
  webServer: [
    {
      command: 'npm run start -- --port 3103',
      url: 'http://localhost:3103/login',
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        APP_URL: 'http://localhost:3103',
        COOKIE_SECURE: 'false',
        RELEASE_NOTES_DISABLED: 'true',
        ENABLED_TEAMS_OVERRIDE: 'TI,ELETRICA,MANUTENCAO',
      },
    },
    {
      command: 'npm run start -- --port 3102',
      url: 'http://localhost:3102/login',
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        APP_URL: 'http://localhost:3102',
        COOKIE_SECURE: 'false',
        RELEASE_NOTES_DISABLED: 'true',
        ENABLED_TEAMS_OVERRIDE: 'TI,ELETRICA,FROTA,OBRAS',
      },
    },
    {
      command: 'npm run start -- --port 3100',
      url: 'http://localhost:3100/login',
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        APP_URL: 'http://localhost:3100',
        COOKIE_SECURE: 'false',
        RELEASE_NOTES_DISABLED: 'true',
      },
    },
    {
      command: 'npm run start -- --port 3101',
      url: 'http://localhost:3101/login',
      reuseExistingServer: false,
      timeout: 60000,
      env: {
        APP_URL: 'http://localhost:3101',
        COOKIE_SECURE: 'false',
        RELEASE_NOTES_DISABLED: 'false',
      },
    },
  ],
});
