import { expect, test } from '@playwright/test';
import { openRenewConfirmation } from '../src/renew-preview.js';

function renderRenewFixture(pointType = 'Monthly points', duration = '1Month') {
  return `<!doctype html>
  <html lang="en">
    <body>
      <table aria-label="Accounts">
        <thead><tr><th>Index</th><th>Account</th><th>Buyer name</th><th>Operate</th></tr></thead>
        <tbody>
          <tr data-account-row>
            <td>1</td><td>ACC-FOUND-001</td><td>Fixture One</td>
            <td><span class="ant-dropdown-trigger"><span role="img" aria-label="more">…</span></span></td>
          </tr>
        </tbody>
      </table>
      <ul role="menu" hidden>
        <li role="menuitem">Renew service</li>
      </ul>
      <section role="dialog" aria-labelledby="renew-title" hidden>
        <h2 id="renew-title">Renew service</h2>
        <div class="ant-select-selection-item">Basic Plan</div>
        <div class="ant-select-selection-item">${pointType}</div>
        <div class="ant-select-selection-item">${duration}</div>
        <input type="number" role="spinbutton" aria-label="1.00" value="1.00" disabled>
        <button type="button">Cancel</button>
        <button id="form-confirm" type="button">Confirm</button>
      </section>
      <div role="tooltip" hidden>
        Please confirm whether to renew this account.
        <button type="button">Cancel</button>
        <button id="final-ok" type="button">OK</button>
      </div>
      <script>
        window.renewCommitted = false;
        document.querySelector('.ant-dropdown-trigger').addEventListener('click', () => {
          document.querySelector('[role="menu"]').hidden = false;
        });
        document.querySelector('[role="menuitem"]').addEventListener('click', () => {
          document.querySelector('[role="dialog"]').hidden = false;
          document.querySelector('[role="menu"]').hidden = true;
        });
        document.querySelector('#form-confirm').addEventListener('click', () => {
          document.querySelector('[role="tooltip"]').hidden = false;
        });
        document.querySelector('#final-ok').addEventListener('click', () => {
          window.renewCommitted = true;
        });
      </script>
    </body>
  </html>`;
}

test('opens the final Renew confirmation but never clicks OK', async ({ page }) => {
  await page.setContent(renderRenewFixture());
  const row = page.locator('tbody tr[data-account-row]');

  const result = await openRenewConfirmation(page, row);

  expect(result).toEqual({ status: 'renew_confirmation_ready', finalOkClicked: false });
  await expect(page.getByText('Please confirm whether to renew this account.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'OK', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.renewCommitted)).toBe(false);
});

test('refuses to open final confirmation when the preset differs from approved defaults', async ({ page }) => {
  await page.setContent(renderRenewFixture('Yearly points', '3Month'));
  const row = page.locator('tbody tr[data-account-row]');

  const result = await openRenewConfirmation(page, row);

  expect(result).toEqual({ status: 'renew_configuration_unexpected', errorCode: 'renew_defaults_changed' });
  await expect(page.getByText('Please confirm whether to renew this account.', { exact: false })).toBeHidden();
  expect(await page.evaluate(() => window.renewCommitted)).toBe(false);
});
