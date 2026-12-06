import { readFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { openRenewConfirmation } from '../src/renew-preview.js';
import { AUTHENTICATED_PANEL_ROUTES } from '../src/operator-auth-state.js';

const OPERATOR_WAIT_MS = 15 * 60 * 1_000;
const SEARCH_TIMEOUT_MS = 15_000;
const ALLOWED_PANEL_ORIGIN = 'https://panel-web.resell.media';
const NONESSENTIAL_BLOCKED_ORIGINS = new Set([
  'https://static.cloudflareinsights.com',
  'https://api.iconify.design',
  'https://api.simplesvg.com',
  'https://api.unisvg.com',
]);

function report(status, fields = {}) {
  console.log(JSON.stringify({ stage: 'operator_session', status, ...fields }));
}

function waitForShutdown() {
  return new Promise((resolve) => {
    process.once('SIGTERM', resolve);
    process.once('SIGINT', resolve);
  });
}

async function waitForManualLogin(page) {
  await page.waitForFunction(
    (authenticatedRoutes) => {
      const route = window.location.hash.toLowerCase().split('?')[0];
      return authenticatedRoutes.includes(route) || route.startsWith('#/dashboard/');
    },
    ['#/info/accountsecurity', '#/account/list', '#/dashboard'],
    undefined,
    { timeout: OPERATOR_WAIT_MS },
  );
}

async function waitForAccountTable(page) {
  await page.waitForFunction(
    () => {
      const table = document.querySelector('.ant-table');
      const body = document.querySelector('.ant-table-tbody');
      const spinner = document.querySelector('.ant-spin-spinning');
      const placeholder = document.querySelector('.ant-table-placeholder');
      const rows = [...document.querySelectorAll('.ant-table-tbody > tr')].filter(
        (row) => !row.classList.contains('ant-table-placeholder') && !row.classList.contains('ant-table-measure-row'),
      );
      return table && body && !spinner && (placeholder || rows.length > 0);
    },
    undefined,
    { timeout: SEARCH_TIMEOUT_MS },
  );
}

async function searchPanelAccount(page, panelOrigin, target) {
  const startedAt = Date.now();
  const input = page.locator('#form_item_keyword');
  try {
    await input.waitFor({ state: 'visible', timeout: SEARCH_TIMEOUT_MS });
  } catch {
    return { status: 'ui_error', resultCount: 0, errorCode: 'account_filter_not_ready' };
  }
  if (await input.count() !== 1 || !(await input.isVisible())) {
    return { status: 'ui_error', resultCount: 0, errorCode: 'account_filter_missing' };
  }

  const searchButton = page.getByRole('button', { name: 'Search', exact: true });
  if (await searchButton.count() !== 1 || !(await searchButton.isVisible())) {
    return { status: 'ui_error', resultCount: 0, errorCode: 'search_button_missing' };
  }

  const tables = page.locator('table');
  if (await tables.count() !== 1) {
    return { status: 'ui_error', resultCount: 0, errorCode: 'table_count_before_search' };
  }

  const table = tables.first();
  const headers = (await table.locator('thead th').allInnerTexts()).map((text) => text.trim());
  const accountIndex = headers.indexOf('Account');
  const buyerNameIndex = headers.indexOf('Buyer name');
  if (
    accountIndex < 0 ||
    buyerNameIndex < 0 ||
    headers.lastIndexOf('Account') !== accountIndex ||
    headers.lastIndexOf('Buyer name') !== buyerNameIndex
  ) {
    return { status: 'ui_error', resultCount: 0, errorCode: 'identity_columns_missing_or_duplicated' };
  }

  await input.fill(target.account, { timeout: SEARCH_TIMEOUT_MS });
  const searchResponse = page.waitForResponse((response) => {
    try {
      const url = new URL(response.url());
      return url.origin === panelOrigin && ['xhr', 'fetch'].includes(response.request().resourceType());
    } catch {
      return false;
    }
  }, { timeout: SEARCH_TIMEOUT_MS });

  await searchButton.click({ timeout: SEARCH_TIMEOUT_MS });
  const response = await searchResponse;
  if (response.status() >= 500) {
    return { status: 'search_error', resultCount: 0, errorCode: 'panel_response_error' };
  }

  await waitForAccountTable(page);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const rowValues = await table.locator('tbody > tr').evaluateAll(
    (rows, indexes) => rows
      .filter((row) => !row.classList.contains('ant-table-placeholder') && !row.classList.contains('ant-table-measure-row'))
      .map((row, dataIndex) => {
        const cells = row.querySelectorAll('td');
        return {
          dataIndex,
          cellCount: cells.length,
          account: cells[indexes.accountIndex]?.textContent?.trim() ?? '',
          buyerName: cells[indexes.buyerNameIndex]?.textContent?.trim() ?? '',
        };
      }),
    { accountIndex, buyerNameIndex },
  );

  if (rowValues.some((row) => row.cellCount <= Math.max(accountIndex, buyerNameIndex))) {
    return { status: 'ui_error', resultCount: rowValues.length, errorCode: 'identity_cells_missing' };
  }

  const pagers = page.locator('.ant-pagination');
  if (await pagers.count() !== 1) {
    return { status: 'incomplete', resultCount: rowValues.length, errorCode: 'pagination_not_verifiable' };
  }
  const nextButtons = pagers.first().locator('.ant-pagination-next');
  if (await nextButtons.count() !== 1) {
    return { status: 'incomplete', resultCount: rowValues.length, errorCode: 'next_page_control_missing' };
  }
  const nextIsDisabled = await nextButtons.first().evaluate((element) =>
    element.classList.contains('ant-pagination-disabled') || element.getAttribute('aria-disabled') === 'true',
  );
  if (!nextIsDisabled) {
    return { status: 'incomplete', resultCount: rowValues.length, errorCode: 'additional_pages_available' };
  }

  let result;
  if (rowValues.length === 0) {
    result = { status: 'not_found', resultCount: 0 };
  } else if (rowValues.length > 1) {
    result = { status: 'ambiguous', resultCount: rowValues.length };
  } else if (rowValues[0].account !== target.account) {
    result = { status: 'mismatch', resultCount: 1 };
  } else if (rowValues[0].buyerName !== target.buyerName) {
    result = { status: 'identity_mismatch', resultCount: 1 };
  } else {
    result = { status: 'found', resultCount: 1 };
  }

  return {
    ...result,
    durationMs: Date.now() - startedAt,
    ...(result.status === 'found'
      ? { targetRow: table.locator('tbody > tr:not(.ant-table-placeholder):not(.ant-table-measure-row)').nth(rowValues[0].dataIndex) }
      : {}),
  };
}

async function main() {
  const mode = process.env.OPERATOR_MODE;
  if (mode !== 'smoke' && mode !== 'panel') {
    report('configuration_error', { errorCode: 'operator_mode_invalid' });
    process.exitCode = 1;
    return;
  }

  let currentStage = 'launch_browser';
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    serviceWorkers: 'block',
    acceptDownloads: false,
  });
  const blockedOrigins = new Set();

  try {
    currentStage = 'install_network_guard';
    const allowedOrigin = mode === 'panel' ? ALLOWED_PANEL_ORIGIN : null;
    await context.route('**/*', async (route) => {
      let url;
      try {
        url = new URL(route.request().url());
      } catch {
        await route.abort('blockedbyclient');
        return;
      }

      if (['about:', 'data:', 'blob:'].includes(url.protocol) || url.origin === allowedOrigin) {
        await route.continue();
        return;
      }

      if (!blockedOrigins.has(url.origin)) {
        blockedOrigins.add(url.origin);
        report('blocked_origin', { origin: url.origin });
      }
      await route.abort('blockedbyclient');
    });

    const page = await context.newPage();
    if (mode === 'smoke') {
      currentStage = 'viewer_smoke';
      await page.setContent('<main><h1>Docker Chromium viewer ready</h1><p>Local smoke page; no external access.</p></main>');
      report('viewer_smoke_ready');
      await waitForShutdown();
      return;
    }

    const panelUrl = new URL(process.env.PANEL_URL ?? '');
    if (panelUrl.protocol !== 'https:' || panelUrl.origin !== ALLOWED_PANEL_ORIGIN) {
      report('configuration_error', { errorCode: 'panel_origin_not_allowlisted' });
      process.exitCode = 1;
      return;
    }
    if (!process.env.PANEL_TARGET_FILE) {
      report('configuration_error', { errorCode: 'panel_target_file_missing' });
      process.exitCode = 1;
      return;
    }

    const target = JSON.parse(await readFile(process.env.PANEL_TARGET_FILE, 'utf8'));
    if (typeof target.account !== 'string' || !target.account.trim() || typeof target.buyerName !== 'string' || !target.buyerName.trim()) {
      report('configuration_error', { errorCode: 'panel_target_invalid' });
      process.exitCode = 1;
      return;
    }

    currentStage = 'open_panel_login';
    await page.goto(panelUrl.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    report('manual_login_required', { origin: panelUrl.origin });
    currentStage = 'wait_for_manual_login';
    try {
      await page.waitForFunction(
        (authenticatedRoutes) => {
          const route = window.location.hash.toLowerCase().split('?')[0];
          return authenticatedRoutes.includes(route) || route.startsWith('#/dashboard/');
        },
        AUTHENTICATED_PANEL_ROUTES,
        { timeout: OPERATOR_WAIT_MS },
      );
    } catch {
      report('manual_login_timeout', { blockedOrigins: [...blockedOrigins] });
      await waitForShutdown();
      return;
    }

    const criticalBlockedOrigins = [...blockedOrigins]
      .filter((origin) => !NONESSENTIAL_BLOCKED_ORIGINS.has(origin));
    if (criticalBlockedOrigins.length > 0) {
      currentStage = 'blocked_origins_after_login';
      report('blocked_origin', { blockedOrigins: criticalBlockedOrigins });
      await waitForShutdown();
      return;
    }
    if (blockedOrigins.size > 0) {
      report('optional_origins_blocked', { count: blockedOrigins.size });
    }

    currentStage = 'open_account_list';
    await page.goto(`${panelUrl.origin}/#/account/list`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    currentStage = 'search_account';
    const result = await searchPanelAccount(page, panelUrl.origin, target);
    const { targetRow, ...summary } = result;
    report(result.status, {
      resultCount: summary.resultCount,
      durationMs: summary.durationMs ?? 0,
      ...(summary.errorCode ? { errorCode: summary.errorCode } : {}),
    });
    if (result.status === 'found' && targetRow) {
      currentStage = 'open_renew_confirmation';
      const preview = await openRenewConfirmation(page, targetRow);
      report(preview.status, {
        ...(preview.errorCode ? { errorCode: preview.errorCode } : {}),
        ...(preview.finalOkClicked === false ? { finalOkClicked: false } : {}),
      });
    }
    await waitForShutdown();
  } catch (error) {
    report('operator_session_error', {
      errorCode: `${currentStage}:${error?.name ?? 'unexpected'}`,
      blockedOrigins: [...blockedOrigins],
    });
    await waitForShutdown();
    process.exitCode = 1;
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

await main();
