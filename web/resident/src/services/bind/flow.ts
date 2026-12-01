export const FAMILY_PATH = '/s/bind/family';
export const LOGIN_PATH = '/s/bind/login';

export function familyQuery(invite: string | null) {
  return invite && /^[0-9a-f]{32}$/.test(invite) ? `?invite=${invite}` : '';
}
