import { Camera, ChevronRight, Filter, ImagePlus, RefreshCw, ScanLine } from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppleInfoLink,
  Emoji,
  Empty,
  ErrorState,
  FamilyGlassPicker,
  Pill,
  Sk,
  Skeleton,
  useLoad,
} from '../../../components';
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

  const isEmptyState = Boolean(data && !error && reports.length === 0);

  return (
    <div className={`r-page rp-page bl-page${isEmptyState ? ' is-empty-stage' : ''}`}>
      <BillsHeader title="报告解读" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />
      <div className={`r-scroll rp-scroll is-home${isEmptyState ? ' is-empty-scroll' : ''}`}>
        {people && <Who people={people} current={id} />}

        {isEmptyState ? (
          /* 1:1 复刻视频空态：纸质体检单 → 扫描光束 → iPhone 灵动岛数字化解读卡片 */
          <section className="rp-v-empty" aria-label="开始解读报告">
            <div className="rp-v-stage" aria-hidden="true">
              <span className="rp-v-corner is-tl" />
              <span className="rp-v-corner is-tr" />
              <span className="rp-v-corner is-bl" />
              <span className="rp-v-corner is-br" />

              {/* 底层：纸质体检化验单 */}
              <div className="rp-v-paper">
                <div className="rp-v-paper-title">检验报告单</div>
                <div className="rp-v-paper-sec">生化与血常规</div>
                <div className="rp-v-paper-row">
                  <b>空腹血糖</b>
                  <span>6.4 mmol/L ↑</span>
                </div>
                <div className="rp-v-paper-row">
                  <b>总胆固醇</b>
                  <span>5.6 mmol/L ↑</span>
                </div>
                <div className="rp-v-paper-sec">常规项目</div>
                <div className="rp-v-paper-row">
                  <b>血红蛋白</b>
                  <span>138 g/L</span>
                </div>
                <div className="rp-v-paper-row is-fade">
                  <b>白细胞计数</b>
                  <span>6.2 ×10⁹/L</span>
                </div>
              </div>

              {/* 上层：扫描线经过后无缝显形的 iPhone 灵动岛解读卡片 */}
              <div className="rp-v-phone">
                <div className="rp-v-status">
                  <span>9:41</span>
                  <span className="rp-v-island" />
                  <span className="rp-v-sig" />
                </div>
                <div className="rp-v-ph-head">
                  <strong>体检报告解读</strong>
                  <small>已提取 4 项 · 2 项需留意</small>
                </div>
                <div className="rp-v-ph-pills">
                  <span className="is-on">全部</span>
                  <span>偏高 2</span>
                  <span>正常</span>
                </div>
                <div className="rp-v-ph-item">
                  <span className="rp-v-ph-dot is-rose" />
                  <div>
                    <b>空腹血糖 6.4 ↑</b>
                    <small>略偏高 · 少吃精制主食</small>
                  </div>
                </div>
                <div className="rp-v-ph-item">
                  <span className="rp-v-ph-dot is-amber" />
                  <div>
                    <b>总胆固醇 5.6 ↑</b>
                    <small>边缘升高 · 3 个月复查</small>
                  </div>
                </div>
                <div className="rp-v-ph-item is-fade">
                  <span className="rp-v-ph-dot is-mint" />
                  <div>
                    <b>血红蛋白 138</b>
                    <small>指标正常 · 保持现状</small>
                  </div>
                </div>
              </div>

              {/* 扫过的发光薄荷绿激光束 */}
              <div className="rp-v-beam" />
            </div>

            <div className="rp-v-copy">
              <h2>拍一张，大白话讲清楚</h2>
              <p>对准体检单、化验单，最多连拍 {pagesMax} 页；AI 自动提取指标、标出异常并给出大白话建议。</p>
            </div>

            <div className="rp-v-actions">
              <Link className="rp-v-btn-primary" to={`${BASE}/new${qs}`}>
                <Camera size={18} strokeWidth={2.1} aria-hidden="true" />
                拍报告
              </Link>
              <Link className="rp-v-btn-glass" to={`${BASE}/new${albumQs}`}>
                <ImagePlus size={18} strokeWidth={2.1} aria-hidden="true" />
                从相册选
              </Link>
            </div>

            <div className="rp-v-foot">
              <AppleInfoLink
                label="隐私与免责说明…"
                note="报告仅本人和授权家属可见，照片识别完成后自动删除不保存；AI 解读仅供参考，不替代医生诊断。"
              />
            </div>
          </section>
        ) : (
          <>
            {/* ① 四角取景框扫描卡（已有报告时展示紧凑入口） */}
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
                              <span
                                className={`rp-a-node${r.urgent ? ' is-urgent' : r.abnormal > 0 ? ' is-warn' : ''}`}
                              />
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
              <AppleInfoLink
                label="隐私与免责说明…"
                note="报告仅本人和授权家属可见，照片识别完成后自动删除不保存；AI 解读仅供参考，不替代医生诊断。"
              />
            </div>
          </>
        )}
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
