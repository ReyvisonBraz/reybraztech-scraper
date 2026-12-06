const DEFAULT_TIMEOUT_MS = 5_000;

export async function openRenewConfirmation(page, targetRow, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const moreIcon = targetRow.locator('[aria-label="more"]');
  if (await moreIcon.count() !== 1) {
    return { status: 'ui_error', errorCode: 'row_action_menu_missing' };
  }

  const actionTrigger = targetRow.locator('.ant-dropdown-trigger');
  if (await actionTrigger.count() !== 1) {
    return { status: 'ui_error', errorCode: 'row_action_trigger_missing' };
  }
  await actionTrigger.scrollIntoViewIfNeeded({ timeout: timeoutMs });
  await actionTrigger.click({ timeout: timeoutMs });

  const renewItems = page.getByRole('menuitem', { name: 'Renew service', exact: true });
  try {
    await renewItems.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    return { status: 'ui_error', errorCode: 'renew_menu_item_missing' };
  }
  if (await renewItems.count() !== 1) {
    return { status: 'ui_error', errorCode: 'renew_menu_item_ambiguous' };
  }
  await renewItems.click({ timeout: timeoutMs });

  const dialogs = page.getByRole('dialog').filter({ hasText: 'Renew service' });
  if (await dialogs.count() !== 1) {
    return { status: 'ui_error', errorCode: 'renew_dialog_missing' };
  }
  const dialog = dialogs.first();
  await dialog.waitFor({ state: 'visible', timeout: timeoutMs });

  const selectedValues = (await dialog.locator('.ant-select-selection-item').allInnerTexts())
    .map((value) => value.trim());
  const points = dialog.getByRole('spinbutton');
  if (
    !selectedValues.includes('Basic Plan') ||
    !selectedValues.includes('Monthly points') ||
    !selectedValues.includes('1Month') ||
    await points.count() !== 1 ||
    await points.inputValue() !== '1.00'
  ) {
    return { status: 'renew_configuration_unexpected', errorCode: 'renew_defaults_changed' };
  }

  const formConfirm = dialog.getByRole('button', { name: 'Confirm', exact: true });
  if (await formConfirm.count() !== 1 || !(await formConfirm.isEnabled())) {
    return { status: 'ui_error', errorCode: 'renew_form_confirm_missing' };
  }
  await formConfirm.click({ timeout: timeoutMs });

  const finalPrompt = page.getByText('Please confirm whether to renew this account.', { exact: false });
  try {
    await finalPrompt.waitFor({ state: 'visible', timeout: timeoutMs });
  } catch {
    return { status: 'ui_error', errorCode: 'final_confirmation_missing' };
  }

  const okButtons = page.getByRole('button', { name: 'OK', exact: true });
  const cancelButtons = page.getByRole('button', { name: 'Cancel', exact: true });
  if (await okButtons.count() !== 1 || await cancelButtons.count() < 1) {
    return { status: 'ui_error', errorCode: 'final_confirmation_controls_missing' };
  }

  return { status: 'renew_confirmation_ready', finalOkClicked: false };
}
