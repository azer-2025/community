import {
  Activity,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Copy,
  Eye,
  FileScan,
  FolderHeart,
  Pill as PillIcon,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useResidentToken } from '../../api/client';
import { ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../components';
import { useHome } from '../../demo/DemoApp';
import { menuShows } from '../../demo/ui';
import { askButler } from '../../lib/link-bus';
import { LOGIN_PATH } from '../bind/flow';
import { KIND_NAMES, KINDS, TONE, timeText } from '../chronic/api';
import { ArchiveGlassMenu, ArchiveHeader, type ArchiveMenuItem, BmiGauge, KIND_STYLE, stagger } from './ArchiveUi';
import {
  type ArchivePayload,
  type ArchiveView,
  BASE,
  createMember,
  deleteMember,
  type HealthArchive,
  isArchiveLoopback,
  listMembers,
  loadArchive,
  type MemberArchive,
  type MemberPayload,
  SAMPLE_PATH,
  saveSelfArchive,
  updateMember,
} from './api';
import { ArchiveFormSheet, MemberSwitcher, PassportArchive, type SwitcherPerson } from './FamilyPassport';
import { SAMPLE_ARCHIVE } from './sample';
import './health-archive.css';

const SK_TILES = ['t1', 't2', 't3', 't4'] as const;

function calcAge(birthDate: string | null): string {
  if (!birthDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate);
  if (!m) return '';
  const now = new Date();
  let age = now.getFullYear() - Number(m[1]);
  const md = (now.getMonth() + 1) * 100 + now.getDate();
  if (md < Number(m[2]) * 100 + Number(m[3])) age -= 1;
  return age >= 0 && age <= 130 ? `${birthDate}（${age} 岁）` : birthDate;
}

function splitReading(text: string, unit?: string): { num: string; suffix: string } {
  const clean = text.trim();
  if (unit && clean.endsWith(unit)) {
    return { num: clean.slice(0, -unit.length).trim(), suffix: unit };
  }
  const m = /^([\d./]+)\s*(.*)$/.exec(clean);
  if (m?.[1]) return { num: m[1], suffix: m[2] };
  return { num: clean, suffix: '' };
}

function archiveSummary(a: HealthArchive, sample: boolean): string {
  const lines = [sample ? '【健康档案（测试样例）】' : '【个人健康档案】'];
  if (a.birth_date) lines.push(`出生日期：${calcAge(a.birth_date)}`);
  if (a.sex_name) lines.push(`性别：${a.sex_name}`);
  if (a.height_cm != null) lines.push(`身高：${a.height_cm} cm`);
  if (a.weight_kg != null) lines.push(`体重：${a.weight_kg} kg`);
  if (a.bmi != null) lines.push(`BMI：${a.bmi}`);
  if (a.blood_type_name) lines.push(`血型：${a.blood_type_name}`);
  if (a.allergies) lines.push(`过敏史：${a.allergies}`);
  if (a.conditions) lines.push(`基础病：${a.conditions}`);
  if (a.medications) lines.push(`长期用药：${a.medications}`);
  if (a.emergency_contact) lines.push(`紧急联系人：${a.emergency_contact}`);
  if (a.note) lines.push(`备注：${a.note}`);
  return lines.join('\n');
}

function localSummary(overview: Extract<ArchiveView, { source: 'local' }>['overview']): string {
  const lines = ['【本机健康记录】'];
  if (overview) {
    for (const k of KINDS) {
      const r = overview.latest[k];
      lines.push(`${KIND_NAMES[k]}：${r?.text || '暂无记录'}`);
    }
    if (overview.next_followup?.next_on) lines.push(`下次随访：${overview.next_followup.next_on}`);
  }
  return lines.join('\n');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 回退到旧接口
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function HealthArchiveRoutes() {
  const { menu, reloadMenu } = useHome();
  const token = useResidentToken();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  // 独立路由 /r/s/health-archive/ 位于 DemoApp 之外时，HomeContext 的 menu 为 undefined；默认直接放行并由后端鉴权
  const hasMenu = !!menu && !('error' in menu);
  const allowArchive = hasMenu ? menuShows(menu, 'health-records') && menuShows(menu, 'health-archive') : true;
  const allowSample = allowArchive && isArchiveLoopback();
  const isSample = allowSample && `${pathname.replace(/\/$/, '')}/` === SAMPLE_PATH;
  const enabled = hasMenu ? menuShows(menu, 'chronic') : true;

  const [refreshTick, setRefreshTick] = useState(0);
  const summaryRef = useRef('');
  const setSummary = useCallback((s: string) => {
    summaryRef.current = s;
  }, []);

  // 记录切入/退出样例的方向以应用弹簧滑移过渡
  const prevSampleRef = useRef(isSample);
  const dir = isSample && !prevSampleRef.current ? 'is-forward' : !isSample && prevSampleRef.current ? 'is-back' : '';
  useEffect(() => {
    prevSampleRef.current = isSample;
  }, [isSample]);

  if (!token) return <Navigate to={`${LOGIN_PATH}?next=${encodeURIComponent(BASE)}`} replace />;

  const menuItems: ArchiveMenuItem[] = [];
  if (allowSample) {
    menuItems.push(
      isSample
        ? {
            key: 'exit-sample',
            label: '退出样例预览',
            icon: <ArrowLeft size={17} strokeWidth={2} />,
            onClick: () => navigate(BASE, { replace: true }),
          }
        : {
            key: 'sample',
            label: '查看样例档案',
            icon: <Eye size={17} strokeWidth={2} />,
            onClick: () => navigate(SAMPLE_PATH),
          },
    );
  }
  if (!isSample) {
    menuItems.push({
      key: 'refresh',
      label: '刷新档案',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      onClick: () => {
        setRefreshTick((n) => n + 1);
        toast('正在刷新档案');
      },
    });
  }
  if (enabled) {
    menuItems.push({
      key: 'add',
      label: '记一笔测量',
      icon: <Plus size={17} strokeWidth={2.2} />,
      dividerBefore: menuItems.length > 0,
      onClick: () => navigate('/s/chronic/add'),
    });
  }
  menuItems.push(
    {
      key: 'report',
      label: '拍体检报告',
      icon: <FileScan size={16} strokeWidth={2} />,
      dividerBefore: menuItems.length > 0 && !enabled,
      onClick: () => navigate('/s/report/new'),
    },
    {
      key: 'med',
      label: '今日用药',
      icon: <PillIcon size={16} strokeWidth={2} />,
      onClick: () => navigate('/s/medication/'),
    },
    {
      key: 'chronic',
      label: '慢病监测',
      icon: <Activity size={16} strokeWidth={2} />,
      onClick: () => navigate('/s/chronic/'),
    },
  );
  menuItems.push({
    key: 'ai',
    label: '带档案问 AI 管家',
    icon: <Sparkles size={16} strokeWidth={2} />,
    dividerBefore: true,
    onClick: () => {
      const txt = isSample ? archiveSummary(SAMPLE_ARCHIVE, true) : summaryRef.current;
      askButler(navigate, {
        prompt: txt
          ? `以下是我的健康档案摘要，帮我看看日常饮食、运动和定期体检需要注意什么：\n${txt.slice(0, 420)}`
          : '我想了解一下健康档案里一般需要重点关注哪些基础指标？',
        source: {
          kind: isSample ? 'local' : 'link',
          label: isSample ? '样例健康档案' : '健康档案',
          to: isSample ? SAMPLE_PATH : BASE,
        },
      });
    },
  });
  menuItems.push({
    key: 'copy',
    label: '复制档案摘要',
    icon: <Copy size={16} strokeWidth={2} />,
    dividerBefore: menuItems.length > 0 && !enabled,
    onClick: () => {
      const txt = isSample ? archiveSummary(SAMPLE_ARCHIVE, true) : summaryRef.current;
      if (!txt) {
        toast('暂无可复制的档案内容', 'err');
        return;
      }
      copyText(txt).then((ok) => toast(ok ? '已复制档案摘要' : '复制失败，请稍后重试', ok ? undefined : 'err'));
    },
  });

  return (
    <div className="r-page ha-page">
      <ArchiveHeader
        title={isSample ? '样例档案' : '健康档案'}
        right={allowArchive ? <ArchiveGlassMenu items={menuItems} /> : undefined}
      />
      <div className="r-scroll ha-scroll">
        {menu && 'error' in menu ? (
          <ErrorState message={menu.error} onRetry={reloadMenu} />
        ) : !allowArchive ? (
          <ErrorState message="健康档案服务未开放" />
        ) : (
          <Routes>
            <Route
              index
              element={
                <View
                  key={`${token}:${enabled}`}
                  enabled={enabled}
                  refreshTick={refreshTick}
                  dir={dir}
                  onSummary={setSummary}
                />
              }
            />
            {allowSample && (
              <Route
                path="sample"
                element={<Archive archive={SAMPLE_ARCHIVE} sample chronicEnabled={enabled} dir={dir} />}
              />
            )}
            <Route path="*" element={<Navigate to={BASE} replace />} />
          </Routes>
        )}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <Skeleton className="ha-stage">
      <div className="ha-hero">
        <div className="ha-hero-top">
          <Sk w={44} h={44} r={15} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <Sk w="48%" h={19} r={6} />
            <Sk w="68%" h={13} r={5} />
          </div>
        </div>
        <div className="ha-stats">
          {SK_TILES.map((k) => (
            <div key={k} className="ha-stat">
              <Sk w={40} h={18} r={6} />
              <Sk w={28} h={12} r={4} />
            </div>
          ))}
        </div>
      </div>
      <div className="ha-bento">
        {SK_TILES.map((k) => (
          <div key={k} className="ha-tile">
            <Sk w="55%" h={16} r={5} />
            <Sk w="68%" h={24} r={7} />
            <Sk w="42%" h={12} r={4} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function View({
  enabled,
  refreshTick,
  dir,
  onSummary,
}: {
  enabled: boolean;
  refreshTick: number;
  dir: string;
  onSummary: (s: string) => void;
}) {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => loadArchive(enabled), [enabled]);
  const [members, reloadMembers] = useLoad(listMembers, []);
  const [selectedId, setSelectedId] = useState(0);
  const [sheet, setSheet] = useState<{
    open: boolean;
    mode: 'self' | 'create' | 'edit-member';
    initial: (Partial<HealthArchive> & { name?: string; relation?: string; id?: number }) | null;
  }>({ open: false, mode: 'create', initial: null });
  const [busy, setBusy] = useState(false);

  const prevTick = useRef(refreshTick);
  useEffect(() => {
    if (refreshTick !== prevTick.current) {
      prevTick.current = refreshTick;
      reload();
      reloadMembers();
    }
  }, [refreshTick, reload, reloadMembers]);

  const memberList: MemberArchive[] = members ?? [];
  const activeMember = selectedId > 0 ? (memberList.find((m) => m.id === selectedId) ?? null) : null;

  useEffect(() => {
    if (selectedId > 0 && members && !activeMember) setSelectedId(0);
  }, [selectedId, members, activeMember]);

  useEffect(() => {
    if (!data) {
      onSummary('');
      return;
    }
    if (data.source === 'archive') {
      const target = activeMember ?? data.archive;
      onSummary(
        target
          ? `${activeMember ? `【${activeMember.name} · ${activeMember.relation || '家人'}】\n` : ''}${archiveSummary(target, false)}`
          : '',
      );
    } else {
      onSummary(localSummary(data.overview));
    }
  }, [data, activeMember, onSummary]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (data.source !== 'archive') {
    return <LocalRecords overview={data.overview} dir={dir} />;
  }

  const selfArchive = data.archive;
  const people: SwitcherPerson[] = [
    {
      id: 0,
      name: '我',
      relation: '本人',
      subtitle:
        selfArchive?.blood_type_name && selfArchive.blood_type_name !== '不清楚'
          ? `${selfArchive.blood_type_name} 型 · 本人档案`
          : '本人健康档案',
      isSelf: true,
    },
    ...memberList.map((m) => ({
      id: m.id,
      name: m.name,
      relation: m.relation || '家人',
      subtitle: m.conditions?.trim()
        ? m.conditions.trim().slice(0, 18)
        : m.blood_type_name && m.blood_type_name !== '不清楚'
          ? `${m.blood_type_name} 型`
          : '关联人档案',
      isSelf: false,
    })),
  ];
  const activePerson = people.find((p) => p.id === (activeMember ? activeMember.id : 0)) ?? people[0];
  const activeArchive = activeMember ?? selfArchive;

  const handleDelete = async (p: SwitcherPerson) => {
    if (p.isSelf) return;
    if (!window.confirm(`确定删除「${p.name}」的健康档案吗？删除后无法恢复。`)) return;
    try {
      await deleteMember(p.id);
      toast(`已删除「${p.name}」的档案`);
      if (selectedId === p.id) setSelectedId(0);
      reloadMembers();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const handleSaveSelf = async (body: ArchivePayload) => {
    setBusy(true);
    try {
      await saveSelfArchive(body);
      toast('已保存本人健康档案');
      setSheet((s) => ({ ...s, open: false }));
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMember = async (body: MemberPayload, id?: number) => {
    setBusy(true);
    try {
      if (id) {
        const updated = await updateMember(id, body);
        toast(`已更新「${updated.name}」的档案`);
        setSelectedId(updated.id);
      } else {
        const created = await createMember(body);
        toast(`已添加「${created.name}」的档案`);
        setSelectedId(created.id);
      }
      setSheet((s) => ({ ...s, open: false }));
      reloadMembers();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`ha-stage ${dir}`}>
      <MemberSwitcher
        people={people}
        selectedId={activePerson.id}
        onSelect={setSelectedId}
        onAdd={() => setSheet({ open: true, mode: 'create', initial: null })}
        onDelete={(p) => void handleDelete(p)}
      />
      <PassportArchive
        person={activePerson}
        archive={activeArchive}
        chronicEnabled={enabled}
        onEdit={() =>
          setSheet({
            open: true,
            mode: activeMember ? 'edit-member' : 'self',
            initial: activeMember ?? selfArchive,
          })
        }
        onDelete={activeMember ? () => void handleDelete(activePerson) : undefined}
        onCopy={copyText}
      />
      <ArchiveFormSheet
        open={sheet.open}
        mode={sheet.mode}
        initial={sheet.initial}
        busy={busy}
        onClose={() => setSheet((s) => ({ ...s, open: false }))}
        onSaveSelf={handleSaveSelf}
        onSaveMember={handleSaveMember}
      />
    </div>
  );
}

function LocalRecords({
  overview,
  dir,
}: Pick<Extract<ArchiveView, { source: 'local' }>, 'overview'> & { dir: string }) {
  const next = overview?.next_followup?.next_on;
  const recordedCount = KINDS.filter((kind) => !!overview?.latest[kind]).length;
  const hasReadings = recordedCount > 0;

  return (
    <div className={`ha-stage ${dir}`}>
      {/* 纯白 Apple 概览主卡 */}
      <section className="ha-hero ha-in" style={stagger(0)}>
        <div className="ha-hero-top">
          <span className="ha-hero-ic is-local" aria-hidden="true">
            <FolderHeart size={22} strokeWidth={2} />
          </span>
          <div className="ha-hero-tx">
            <h2>本机健康记录</h2>
            <p>仅展示本人在本机的记录，未同步云端档案</p>
          </div>
          <span className="ha-hero-tag">仅本机</span>
        </div>
        {overview && (
          <div className="ha-stats is-two">
            <div className="ha-stat">
              <b>
                {recordedCount}
                <small>/ {KINDS.length} 项</small>
              </b>
              <span>已记录体征</span>
            </div>
            <div className="ha-stat">
              <b>{next ?? '暂无安排'}</b>
              <span>下次家庭医生随访</span>
            </div>
          </div>
        )}
      </section>

      {overview ? (
        <>
          {/* 2×2 体征 Bento 指标卡 */}
          <section className="ha-section ha-in" style={stagger(1)}>
            <div className="ha-sec-head">
              <h3>最近测量</h3>
              <span>{hasReadings ? '点卡片看趋势' : '暂无数据'}</span>
            </div>
            {hasReadings ? (
              <div className="ha-bento">
                {KINDS.map((kind, i) => {
                  const r = overview.latest[kind];
                  const label = r?.level_name || r?.level_text;
                  const meta = KIND_STYLE[kind];
                  const parsed = r?.text ? splitReading(r.text, r.unit) : null;
                  return (
                    <Link
                      key={kind}
                      className="ha-tile ha-in"
                      style={stagger(i + 1)}
                      to={`/s/chronic/trend?kind=${kind}`}
                    >
                      <div className="ha-tile-head">
                        <span className="ha-tile-label">
                          <span
                            className="ha-tile-ic"
                            style={{ background: meta.tint, color: meta.color }}
                            aria-hidden="true"
                          >
                            {meta.icon}
                          </span>
                          <span>{KIND_NAMES[kind]}</span>
                        </span>
                        {r && label ? (
                          <Pill tone={TONE[r.level]}>{label}</Pill>
                        ) : !r ? (
                          <span className="ha-tile-empty-tag">未记</span>
                        ) : null}
                      </div>
                      <div className={`ha-tile-val${parsed ? '' : ' is-empty'}`}>
                        {parsed ? (
                          <>
                            {parsed.num}
                            {parsed.suffix && <small>{parsed.suffix}</small>}
                          </>
                        ) : (
                          '暂无记录'
                        )}
                      </div>
                      <div className="ha-tile-foot">
                        {r ? <time dateTime={r.measured_at}>{timeText(r.measured_at)}</time> : <span>点击录入</span>}
                        <ChevronRight size={13} aria-hidden="true" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            ) : (
              <div className="ha-panel ha-blank">
                <b>还没有测量记录</b>
                <p>记下血压、血糖、心率或体重，随时看变化趋势</p>
                <Link to="/s/chronic/add" className="ha-blank-btn">
                  <Plus size={15} strokeWidth={2.4} />
                  记一笔
                </Link>
              </div>
            )}
          </section>

          {/* 快捷与随访白卡 */}
          <section className="ha-section ha-in" style={stagger(5)}>
            <div className="ha-sec-head">
              <h3>随访与快捷记录</h3>
            </div>
            <div className="ha-panel">
              <Link className="ha-link" to="/s/chronic/followups">
                <span className="ha-link-ic" aria-hidden="true">
                  <CalendarDays size={18} strokeWidth={2} />
                </span>
                <div className="ha-visit">
                  <b>家庭医生随访</b>
                  <small>{next ? `下次随访 ${next}` : '暂无下次随访安排'}</small>
                </div>
                <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
              </Link>
              {hasReadings && (
                <Link className="ha-link" to="/s/chronic/add">
                  <span className="ha-link-ic is-accent" aria-hidden="true">
                    <Plus size={18} strokeWidth={2.2} />
                  </span>
                  <div className="ha-visit">
                    <b>记一笔测量</b>
                    <small>血压、血糖、心率或体重</small>
                  </div>
                  <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
                </Link>
              )}
            </div>
          </section>
        </>
      ) : (
        <p className="ha-note">慢病管理服务未开放，暂时无法查看测量与随访记录。</p>
      )}
      <p className="ha-note">来源：慢病管理。当前本机版本尚不提供过敏史、基础病和长期用药等档案字段。</p>
    </div>
  );
}

function Archive({
  archive,
  sample = false,
  chronicEnabled,
  dir,
}: {
  archive: HealthArchive | null;
  sample?: boolean;
  chronicEnabled: boolean;
  dir: string;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  if (!archive) {
    return (
      <div className={`ha-stage ${dir}`}>
        <div className="ha-panel ha-blank">
          <b>还没有建立个人健康档案</b>
          <p>建立后可在此查看血型、过敏史、基础病与紧急联系人</p>
        </div>
      </div>
    );
  }

  const hasAllergy = !!archive.allergies?.trim();
  const onCopyContact = () => {
    if (!archive.emergency_contact) return;
    copyText(archive.emergency_contact).then((ok) => {
      if (ok) {
        setCopied(true);
        toast('已复制紧急联系人');
        window.setTimeout(() => setCopied(false), 1800);
      } else {
        toast('复制失败', 'err');
      }
    });
  };

  return (
    <div className={`ha-stage ${dir}`}>
      {/* 纯白 Apple 医疗概览主卡 */}
      <section className="ha-hero ha-in" style={stagger(0)}>
        <div className="ha-hero-top">
          <span className="ha-hero-ic" aria-hidden="true">
            <FolderHeart size={22} strokeWidth={2} />
          </span>
          <div className="ha-hero-tx">
            <h2>{sample ? '测试样例 · 非本人记录' : '我的健康概览'}</h2>
            <p>{sample ? '纯虚构数据，只读预览，不会写入档案' : `更新于 ${archive.updated_at.slice(0, 10)}`}</p>
          </div>
          {sample ? (
            <span className="ha-hero-tag is-sample">样例</span>
          ) : archive.blood_type_name ? (
            <span className="ha-hero-tag">{archive.blood_type_name} 型</span>
          ) : null}
        </div>

        <div className="ha-stats">
          <div className="ha-stat">
            <b>
              {archive.height_cm == null ? '—' : archive.height_cm}
              {archive.height_cm != null && <small>cm</small>}
            </b>
            <span>身高</span>
          </div>
          <div className="ha-stat">
            <b>
              {archive.weight_kg == null ? '—' : archive.weight_kg}
              {archive.weight_kg != null && <small>kg</small>}
            </b>
            <span>体重</span>
          </div>
          <div className="ha-stat">
            <b>{archive.bmi == null ? '—' : archive.bmi.toFixed(1)}</b>
            <span>BMI</span>
          </div>
          <div className="ha-stat">
            <b>{archive.blood_type_name || '—'}</b>
            <span>血型</span>
          </div>
        </div>

        {archive.bmi != null && <BmiGauge bmi={archive.bmi} />}
      </section>

      {/* 过敏史微红细边高亮卡 */}
      {hasAllergy && (
        <section className="ha-allergy ha-in" style={stagger(1)} aria-label="过敏史">
          <span className="ha-allergy-ic" aria-hidden="true">
            <ShieldAlert size={17} strokeWidth={2.2} />
          </span>
          <div className="ha-allergy-tx">
            <small>过敏史</small>
            <b>{archive.allergies}</b>
          </div>
        </section>
      )}

      <section className="ha-section ha-in" style={stagger(2)}>
        <div className="ha-sec-head">
          <h3>基本信息</h3>
        </div>
        <dl className="ha-panel">
          <Info label="出生日期" value={calcAge(archive.birth_date)} />
          <Info label="性别" value={archive.sex_name} />
          <Info label="血型" value={archive.blood_type_name ? `${archive.blood_type_name} 型` : null} />
        </dl>
      </section>

      <section className="ha-section ha-in" style={stagger(3)}>
        <div className="ha-sec-head">
          <h3>基础情况与用药</h3>
        </div>
        <dl className="ha-panel">
          {!hasAllergy && <Info label="过敏" value={null} />}
          <Info label="基础病" value={archive.conditions} />
          <Info label="长期用药" value={archive.medications} />
        </dl>
      </section>

      <section className="ha-section ha-in" style={stagger(4)}>
        <div className="ha-sec-head">
          <h3>紧急联系与备注</h3>
        </div>
        <dl className="ha-panel">
          <div className="ha-row">
            <dt>紧急联系人</dt>
            <dd className={archive.emergency_contact ? '' : 'is-empty'}>
              {archive.emergency_contact ? (
                <button
                  type="button"
                  className={`ha-row-copy${copied ? ' is-copied' : ''}`}
                  aria-label="复制紧急联系人"
                  onClick={onCopyContact}
                >
                  <span>{archive.emergency_contact}</span>
                  {copied ? <Check size={14} strokeWidth={2.6} /> : <Copy size={14} strokeWidth={2} />}
                </button>
              ) : (
                '未填写'
              )}
            </dd>
          </div>
          <Info label="备注" value={archive.note} />
        </dl>
      </section>

      {!sample && chronicEnabled && (
        <section className="ha-section ha-in" style={stagger(5)}>
          <div className="ha-sec-head">
            <h3>快捷联动</h3>
          </div>
          <div className="ha-panel">
            <Link className="ha-link" to="/s/chronic/add">
              <span className="ha-link-ic is-accent" aria-hidden="true">
                <Plus size={18} strokeWidth={2.2} />
              </span>
              <div className="ha-visit">
                <b>记一笔测量</b>
                <small>前往慢病管理记录血压、血糖、心率或体重</small>
              </div>
              <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
            </Link>
            <Link className="ha-link" to="/s/chronic/followups">
              <span className="ha-link-ic" aria-hidden="true">
                <CalendarDays size={18} strokeWidth={2} />
              </span>
              <div className="ha-visit">
                <b>随访记录</b>
                <small>查看家庭医生随访安排与历史</small>
              </div>
              <ChevronRight size={16} className="ha-chev" aria-hidden="true" />
            </Link>
          </div>
        </section>
      )}

      {sample ? (
        <Link className="ha-sample-exit ha-in" style={stagger(5)} to={BASE} replace>
          返回健康档案
        </Link>
      ) : (
        <p className="ha-note">健康档案用于个人查看，不替代医生诊断。</p>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="ha-row">
      <dt>{label}</dt>
      <dd className={value ? '' : 'is-empty'}>{value || '未填写'}</dd>
    </div>
  );
}
