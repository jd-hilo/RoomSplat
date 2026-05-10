export const phoneBaseUrl = 'http://192.168.1.179:5173';

export function currentOrigin() {
  return window.location.origin;
}

export function phoneScanUrl() {
  return `${phoneBaseUrl}/new`;
}

export function routePath() {
  return window.location.pathname;
}

export function navigate(path: string) {
  window.history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
