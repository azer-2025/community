import { useSearchParams } from 'react-router-dom';

/** 在看谁的：地址里 ?p=居民编号，没有就是自己。各页之间跳转都带上它。 */
export function usePatient(): { id: number | undefined; qs: string; amp: string } {
  const [params] = useSearchParams();
  const p = Number(params.get('p'));
  return p ? { id: p, qs: `?p=${p}`, amp: `&p=${p}` } : { id: undefined, qs: '', amp: '' };
}
