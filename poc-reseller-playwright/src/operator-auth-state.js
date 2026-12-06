export const AUTHENTICATED_PANEL_ROUTES = Object.freeze([
  '#/info/accountsecurity',
  '#/account/list',
  '#/dashboard',
]);

export function isAuthenticatedPanelRoute(hash) {
  const route = String(hash ?? '').toLowerCase().split('?')[0];
  return (
    AUTHENTICATED_PANEL_ROUTES.includes(route) ||
    route.startsWith('#/dashboard/')
  );
}
