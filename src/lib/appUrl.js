/** Öffentliche GitHub-Pages-URL der App (Share-Text, Fallback). */
export const SKILLCHECK_DEPLOY_URL = 'https://maesspeed.github.io/Skillcheck/';

export function skillcheckAppUrl() {
  const base = import.meta.env?.BASE_URL || '/Skillcheck/';
  try {
    const origin = globalThis.location?.origin;
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      return new URL(base, origin).href;
    }
  } catch {
    /* ignore */
  }
  if (base.startsWith('http')) return base.endsWith('/') ? base : `${base}/`;
  const path = base.startsWith('/') ? base : `/${base}`;
  return `https://maesspeed.github.io${path.endsWith('/') ? path : `${path}/`}`;
}