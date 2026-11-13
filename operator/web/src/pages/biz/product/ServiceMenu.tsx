import { useState } from 'react';
import { api } from '../../../api/client';
import { Card, LoadError, Loading, Seg, Switch, useAction, useLoad } from '../../../components/ui';
import { dt } from '../../../format';
import { useSession } from '../../../session';
import { BizHead, StatRow, Tag } from '../kit';

type App = 'resident' | 'merchant';

interface Overview {
  apps: Record<App, string>;
  categories: { name: string; family: boolean }[];
  services: { key: string; name: string; category: string; family: boolean; apps: App[] }[];
  communities: { id: number; name: string; active: boolean; off: Record<App, number> }[];
}

interface Item {
  key: string;
  on: boolean;
  updated_at: string | null;
  updated_by: string | null;
}

/**
 * 服务分发（会议结论第五节第 2 条）：居民、商户自己不开关技能，运营在这里按端、按小区决定下发哪些服务，
 * 各端只显示开着的服务入口。没改过的都开着；家庭类服务只能下发到居民端。目录在后端 rules.MENU_*。
 */
export default function ServiceMenu() {
  const { me } = useSession();
  const meta = useLoad(() => api<Overview>('/api/menu'));
  const [app, setApp] = useState<App>('resident');
  const [cid, setCid] = useState<number | null>(null);
  const comms = meta.data?.communities ?? [];
  const community = comms.find((c) => c.id === cid) ?? comms.find((c) => c.name === '澍园小区') ?? comms[0];
  const list = useLoad(
    () =>
      community
        ? api<{ items: Item[] }>(`/api/menu/${community.id}?app=${app}`)
        : Promise.resolve({ items: [] as Item[] }),
    [community?.id, app],
  );
  const { busy, run } = useAction();

  if (meta.error) return <LoadError error={meta.error} onRetry={meta.reload} />;
  if (!meta.data || !community) return <Loading />;
  const d = meta.data;
  const services = d.services.filter((s) => s.apps.includes(app));
  const items = new Map((list.data?.items ?? []).map((i) => [i.key, i]));
  const onCount = services.filter((s) => items.get(s.key)?.on).length;
  const familyOut = app === 'merchant' ? d.services.filter((s) => s.family).length : 0;
  const can = me.can_write;
  const other: App = app === 'resident' ? 'merchant' : 'resident';

  const save = (keys: string[], on: boolean, what: string) =>
    run(
      () => api(`/api/menu/${community.id}`, { method: 'PUT', json: { app, keys, on } }),
      `${on ? '已下发' : '已停发'}${what}`,
    ).then((r) => {
      if (r) {
        list.reload();
        meta.reload();
      }
    });

  return (
    <div className="page">
      <BizHead
        title="服务分发"
        live
        sub="居民、商户自己不开关技能，由运营按端、按小区决定推哪些服务；关掉的服务，那个端的首页和服务页就不显示入口。没改过的默认全开，家庭类服务只下发到居民端。"
        actions={
          <select
            className="select w-auto"
            aria-label="小区"
            value={community.id}
            onChange={(e) => setCid(Number(e.target.value))}
          >
            {comms.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.active ? '' : '（已停用）'}
              </option>
            ))}
          </select>
        }
      />
      <StatRow
        items={[
          {
            label: `${d.apps[app]}在推`,
            value: list.data ? onCount : '—',
            unit: '项',
            foot: `共 ${services.length} 项`,
          },
          {
            label: '停发',
            value: list.data ? services.length - onCount : '—',
            unit: '项',
            foot: `${community.name} · ${d.apps[app]}`,
          },
          {
            label: `${d.apps[other]}停发`,
            value: community.off[other],
            unit: '项',
            foot: `${community.name} · ${d.apps[other]}`,
          },
          app === 'merchant'
            ? { label: '不下发到商户端', value: familyOut, unit: '项', foot: '家庭类服务只在居民端' }
            : {
                label: '分类',
                value: new Set(services.map((s) => s.category)).size,
                unit: '类',
                foot: '家庭类服务只在居民端',
              },
        ]}
      />
      <div className="mt">
        <Seg
          value={app}
          onChange={setApp}
          items={(Object.keys(d.apps) as App[]).map((a) => ({ value: a, label: d.apps[a] }))}
        />
      </div>
      {list.error ? (
        <div className="mt">
          <LoadError error={list.error} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <Loading />
      ) : (
        <div className="grid g2 mt" style={{ alignItems: 'start' }}>
          {d.categories
            .map((cat) => ({ cat, rows: services.filter((s) => s.category === cat.name) }))
            .filter((g) => g.rows.length)
            .map(({ cat, rows }) => {
              const keys = rows.map((s) => s.key);
              const allOn = rows.every((s) => items.get(s.key)?.on);
              return (
                <Card
                  key={cat.name}
                  title={cat.name}
                  hint={cat.family ? '家庭类 · 只下发居民端' : undefined}
                  flush
                  extra={
                    can && (
                      <button
                        className="link small"
                        disabled={busy}
                        onClick={() => save(keys, !allOn, `「${cat.name}」${rows.length} 项`)}
                      >
                        {allOn ? '整类停发' : '整类下发'}
                      </button>
                    )
                  }
                >
                  <ul className="list">
                    {rows.map((s) => {
                      const it = items.get(s.key);
                      const on = !!it?.on;
                      return (
                        <li key={s.key}>
                          <div className="li-main">
                            <div className="li-title">{s.name}</div>
                            <div className="li-sub">
                              <span className="mono">{s.key}</span>
                              {it?.updated_by && ` · ${it.updated_by} ${dt(it.updated_at, true)} 改过`}
                            </div>
                          </div>
                          {!on && <Tag tone="dim">停发</Tag>}
                          <Switch
                            label={on ? `停发${s.name}` : `下发${s.name}`}
                            on={on}
                            disabled={!can || busy}
                            onChange={(v) => save([s.key], v, s.name)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              );
            })}
        </div>
      )}
    </div>
  );
}
