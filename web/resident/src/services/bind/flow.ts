export const FAMILY_PATH = '/demo/account/family';
export const LOGIN_PATH = '/demo/account/login';
export const BIND_PATH = '/demo/account/';

export function safeNext(raw: string | null): string {
  if (!raw || raw.startsWith('//')) return '';
  if (
    (raw.startsWith('/demo/') || raw.startsWith('/s/')) &&
    !raw.startsWith(LOGIN_PATH) &&
    !raw.startsWith('/demo/account/result')
  ) {
    return raw;
  }
  return '';
}

export function familyQuery(invite: string | null) {
  return invite && /^[0-9a-f]{32}$/.test(invite) ? `?invite=${invite}` : '';
}

/** 保留 invite 与 next 深链参数，供登录 ↔ 绑房 ↔ 结果页无损传递 */
export function authQuery(params: URLSearchParams) {
  const out = new URLSearchParams();
  const invite = params.get('invite');
  if (invite && /^[0-9a-f]{32}$/.test(invite)) out.set('invite', invite);
  const next = safeNext(params.get('next'));
  if (next) out.set('next', next);
  const qs = out.toString();
  return qs ? `?${qs}` : '';
}

export function loginDestination(params: URLSearchParams) {
  const invitation = familyQuery(params.get('invite'));
  if (invitation) return `${FAMILY_PATH}${invitation}`;
  return safeNext(params.get('next')) || '/demo/';
}
