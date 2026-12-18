import { Camera, ChevronRight, Filter, ImagePlus, RefreshCw, ScanLine } from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Emoji, Empty, ErrorState, FamilyGlassPicker, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, dayText, getPeople, getReports, type Person, type ReportBrief } from '../api';
import { usePatient } from '../patient';

function monthKey(iso: string | null): string {
  if (!iso || iso.length < 7) return '未知日期';
  const [y, m] = iso.slice(0, 7).split('-').map(Number);
  return y && m ? `${y}年${m}月` : '未知日期';
}

function groupByMonth(reports: ReportBrief[]): { month: string; items: ReportBrief[] }[] {
  const map = new Map<string, ReportBrief[]>();
  for (const r of reports) {
    const key = monthKey(r.report_date ?? r.created_at);
    const list = map.get(key);
    if (list) list.push(r);
    else map.set(key, [r]);
  }
  return [...map.entries()].map(([month, items]) => ({ month, items }));
}

/** 看谁的报告：复用共享 Apple 液态玻璃叠放粉彩头像弹窗。 */
function Who({ people, current }: { people: Person[]; current: number | undefined }) {
  const navigate = useNavigate();
  const items = people.map((p) => ({
    id: p.id,
    name: p.name,
    label: p.me ? '我' : p.name,
    subtitle: p.me ? '本人报告' : '已授权查看',
    active: p.me ? current === undefined : current === p.id,
  }));
  return (
    <FamilyGlassPicker
      items={items}
      onSelect={(pid) => {
        const p = people.find((x) => x.id === pid);
        if (!p) return;
        navigate(p.me ? BASE : `${BASE}?p=${p.id}`, { replace: true });
      }}
    />
  );
}

export default function Home() {
  const { id, qs } = usePatient();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<'all' | 'bad'>('all');
  const [paneDir, setPaneDir] = useState<'none' | 'fwd' | 'back'>('none');

  const [people] = useLoad(getPeople, []);
  const [raw, reload, error] = useLoad(() => getReports(id), [id]);
  // 切换家人时，旧报告不能显示在新名字下面。
  const data = (id === undefined ? raw?.person.me : raw?.person.id === id) ? raw : undefined;
  const whose = data && !data.person.me ? `${data.person.name}的` : '我的';
  const pagesMax = data?.pages_max ?? 6;
  const albumQs = qs ? `${qs}&mode=album` : '?mode=album';

  const reports = data?.reports ?? [];
  const badCount = reports.filter((r) => r.abnormal > 0 || r.urgent).length;
  const visible = useMemo(
    () => (filter === 'bad' ? reports.filter((r) => r.abnormal > 0 || r.urgent) : reports),
    [filter, reports],
  );
  const groups = useMemo(() => groupByMonth(visible), [visible]);

  const switchFilter = (next: 'all' | 'bad') => {
    if (next === filter) return;
    setPaneDir(next === 'bad' ? 'fwd' : 'back');
    setFilter(next);
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'shoot',
      label: '拍新报告',
      icon: <Camera size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/new${qs}`),
    },
    {
      key: 'album',
      label: '从相册选',
      icon: <ImagePlus size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/new${albumQs}`),
    },
    {
      key: 'filter',
      label: filter === 'bad' ? '查看全部报告' : '只看有异常报告',
      icon: <Filter size={17} strokeWidth={2} />,
      onClick: () => switchFilter(filter === 'bad' ? 'all' : 'bad'),
    },
    {
      key: 'reload',
      label: '刷新列表',
      icon: <RefreshCw size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: reload,
    },
  ];

  return (
    <div className="r-page rp-page bl-page">
      <BillsHeader title="报告解读" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />
      <div className="r-scroll rp-scroll is-home">
        {people && <Who people={people} current={id} />}

        {/* ① 四角取景框扫描卡 */}
        <section className="rp-a-scanner rp-a-in" style={{ '--i': 0 } as CSSProperties}>
          <span className="rp-a-corner is-tl" aria-hidden="true" />
          <span className="rp-a-corner is-tr" aria-hidden="true" />
          <span className="rp-a-corner is-bl" aria-hidden="true" />
          <span className="rp-a-corner is-br" aria-hidden="true" />
          <span className="rp-a-scan-ic" aria-hidden="true">
            <ScanLine size={24} strokeWidth={2} />
          </span>
          <h2>拍一张，大白话讲清楚</h2>
          <p>对准体检单、化验单，最多连拍 {pagesMax} 页；识别完成后自动删除原图。</p>
          <div className="rp-a-scan-btns">
            <Link className="r-btn" to={`${BASE}/new${qs}`}>
              <Camera size={18} />
              拍报告
            </Link>
            <Link className="r-btn ghost" to={`${BASE}/new${albumQs}`}>
              <ImagePlus size={18} />
              从相册选
            </Link>
          </div>
        </section>

        {/* ② 档案标题与极简筛选 */}
        <div className="rp-a-bar rp-a-in" style={{ '--i': 1 } as CSSProperties}>
          <div className="rp-a-bar-title">
            <h3>{whose}报告档案</h3>
            {data && <small>共 {reports.length} 份</small>}
          </div>
          {reports.length > 0 && (
            <div className="rp-a-pills" role="tablist" aria-label="筛选报告">
              <span
                className="rp-a-pills-thumb"
                aria-hidden="true"
                style={{ transform: `translate3d(${filter === 'bad' ? 100 : 0}%, 0, 0)` }}
              />
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'all'}
                className={`rp-a-pill${filter === 'all' ? ' is-on' : ''}`}
                onClick={() => switchFilter('all')}
              >
                全部
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === 'bad'}
                className={`rp-a-pill${filter === 'bad' ? ' is-on' : ''}`}
                onClick={() => switchFilter('bad')}
              >
                有异常{badCount > 0 ? ` ${badCount}` : ''}
              </button>
            </div>
          )}
        </div>

        {/* ③ 纵向病历时间轴 */}
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ReportsSkeleton />
        ) : reports.length === 0 ? (
          <Empty>
            <Emoji e="📄" size={34} />
            <p>还没有报告</p>
            <small>体检单、化验单拍下来，这里会按时间留存解读，方便以后对比</small>
          </Empty>
        ) : visible.length === 0 ? (
          <Empty>
            <Emoji e="✅" size={32} />
            <p>没有标出异常的报告</p>
            <small>点击「全部」可查看所有历史解读</small>
          </Empty>
        ) : (
          <div
            key={`${data.person.id}-${filter}`}
            className={`rp-a-timeline rp-a-pane${paneDir === 'fwd' ? ' is-fwd' : paneDir === 'back' ? ' is-back' : ''}`}
          >
            {groups.map((g) => (
              <section key={g.month} className="rp-a-month">
                <div className="rp-a-month-label">{g.month}</div>
                <ol className="rp-a-entries">
                  {g.items.map((r) => {
                    const shownNames = r.abnormal_names.slice(0, 3);
                    const extraCount = r.abnormal_names.length - shownNames.length;
                    return (
                      <li key={r.id} className="rp-a-entry">
                        <div className="rp-a-rail" aria-hidden="true">
                          <span className={`rp-a-node${r.urgent ? ' is-urgent' : r.abnormal > 0 ? ' is-warn' : ''}`} />
                        </div>
                        <Link to={`${BASE}/r/${r.id}${qs}`} className="rp-a-slip">
                          <div className="rp-a-slip-top">
                            <div className="rp-a-slip-meta">
                              <span className="rp-a-kind">{r.kind_name}</span>
                              <span>{dayText(r.report_date ?? r.created_at)}</span>
                            </div>
                            <ChevronRight size={16} className="rp-row-go" aria-hidden="true" />
                          </div>
                          <h4 className="rp-a-slip-title">{r.title}</h4>
                          {r.hospital && <p className="rp-a-slip-hosp">{r.hospital}</p>}
                          {shownNames.length > 0 && (
                            <div className="rp-a-chips">
                              {shownNames.map((name) => (
                                <span key={name} className="rp-a-chip">
                                  {name}
                                </span>
                              ))}
                              {extraCount > 0 && <span className="rp-a-chip is-more">+{extraCount}</span>}
                            </div>
                          )}
                          <div className="rp-a-slip-foot">
                            <div className="rp-a-slip-tags">
                              {r.urgent && <Pill tone="red">建议尽快就医</Pill>}
                              {r.abnormal > 0 ? (
                                <Pill tone="orange">{r.abnormal} 项异常</Pill>
                              ) : (
                                <Pill tone="gray">未标出异常项</Pill>
                              )}
                              {r.rechecks > 0 && <Pill tone="blue">{r.rechecks} 项复查</Pill>}
                            </div>
                            <span>共 {r.items} 项</span>
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        )}

        <div className="rp-a-notes rp-a-in" style={{ '--i': 2 } as CSSProperties}>
          <p className="rp-note">
            <Emoji e="🔒" size={15} className="rp-note-ic" />
            报告只有本人和授权家属能看；照片识别完就删，不保存。
          </p>
          <p className="rp-note">
            <Emoji e="⚠️" size={15} className="rp-note-ic" />
            解读由 AI 生成，仅供参考，不替代医生诊断。
          </p>
        </div>
      </div>
    </div>
  );
}

/** 纵向时间轴骨架占位 */
function ReportsSkeleton() {
  return (
    <Skeleton>
      <div className="rp-a-timeline">
        <div className="rp-a-month">
          <Sk w={74} h={13} r={5} />
          <div className="rp-a-entries">
            {['62%', '48%', '56%'].map((w) => (
              <div key={w} className="rp-a-entry">
                <div className="rp-a-rail" aria-hidden="true">
                  <span className="rp-a-node" />
                </div>
                <div className="rp-a-slip">
                  <div className="rp-a-slip-top">
                    <Sk w={132} h={18} r={6} />
                    <Sk w={14} h={14} r={4} />
                  </div>
                  <Sk w={w} h={18} r={6} />
                  <Sk w="44%" h={13} r={5} />
                  <div className="rp-a-slip-foot">
                    <Sk w={84} h={20} r={10} />
                    <Sk w={42} h={13} r={5} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Skeleton>
  );
}
