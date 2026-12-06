import assert from 'node:assert/strict';
import test from 'node:test';
import { isAuthenticatedPanelRoute } from '../src/operator-auth-state.js';

test('does not mistake the login redirect query for an authenticated route', () => {
  assert.equal(isAuthenticatedPanelRoute('#/login?redirect=/info/accountSecurity'), false);
  assert.equal(isAuthenticatedPanelRoute('#/login'), false);
});

test('recognizes the panel dashboard, account list, and post-login security page', () => {
  assert.equal(isAuthenticatedPanelRoute('#/dashboard/analysis'), true);
  assert.equal(isAuthenticatedPanelRoute('#/dashboard'), true);
  assert.equal(isAuthenticatedPanelRoute('#/account/list'), true);
  assert.equal(isAuthenticatedPanelRoute('#/info/accountSecurity'), true);
});
