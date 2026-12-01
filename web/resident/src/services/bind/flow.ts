export const FAMILY_PATH = '/demo/account/family';
export const LOGIN_PATH = '/demo/account/login';
export const BIND_PATH = '/demo/account/';

export function loginDestination(params: URLSearchParams) {
  const invitation = familyQuery(params.get('invite'));
  if (invitation) return `${FAMILY_PATH}${invitation}`;
  const next = params.get('next');
  return next?.startsWith('/demo/') && !next.startsWith(LOGIN_PATH) ? next : '/demo/';
}

export function familyQuery(invite: string | null) {
  return invite && /^[0-9a-f]{32}$/.test(invite) ? `?invite=${invite}` : '';
}
