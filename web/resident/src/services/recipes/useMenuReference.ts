import { useEffect, useRef, useState } from 'react';
import { ApiError, tokenStore, useResidentToken } from '../../api/client';
import { useLoad } from '../../components';
import { type MenuInput, type MenuVersion, mealLinkAvailable, saveMenu } from './meal-api';

type Saved = { key: string; ref?: MenuVersion; error?: string };

// 保留每个日期区间的独立版本链。连续换菜须串行，迟到的回包不能用于当前可见菜单。
export function useMenuReference(input: MenuInput, generation: number) {
  const token = useResidentToken();
  const [available, checkAgain, probeError] = useLoad(mealLinkAvailable);
  const [saved, setSaved] = useState<Saved>();
  const [retry, setRetry] = useState(0);
  const bases = useRef(new Map<string, MenuVersion>());
  const pending = useRef(Promise.resolve());
  const scope = `${input.days[0]?.date}:${input.days.length}:${generation}`;
  // 菜单由纯函数在渲染时算出；只在实际内容变化时同步，不因展开用料/查看做法而写版本。
  const raw = input.days.length > 0 ? JSON.stringify(input) : '';
  const key = `${scope}:${retry}:${raw}`;
  useEffect(() => {
    if (!token || !available || !raw) return;
    let active = true;
    const push = async () => {
      if (!active || tokenStore.get() !== token) return;
      try {
        const ref = await saveMenu(JSON.parse(raw) as MenuInput, bases.current.get(scope));
        bases.current.set(scope, ref);
        if (active) setSaved({ key, ref });
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) bases.current.delete(scope);
        if (active) setSaved({ key, error: e instanceof Error ? e.message : '请稍后重试' });
      }
    };
    pending.current = pending.current.then(push);
    return () => {
      active = false;
    };
  }, [available, raw, scope, key, token]);

  const current = saved?.key === key ? saved : undefined;
  return {
    enabled: !!token && !!available,
    ref: current?.ref,
    error: probeError || current?.error,
    retry: () => {
      if (probeError) checkAgain();
      else {
        setSaved(undefined);
        setRetry((n) => n + 1);
      }
    },
  };
}
