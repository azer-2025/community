import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  HeartHandshake,
  PhoneCall,
  ShieldCheck,
} from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ApiError, api, clearSensitiveCache } from '../../../api/client';
import {
  Button,
  Empty,
  ErrorState,
  extractPilotInfo,
  NavBar,
  Pill,
  PilotNotice,
  Sk,
  Skeleton,
  useToast,
} from '../../../components';
import { when } from '../api';
import { buildFallbackBrief, GuardedHealthCards, LocalBriefCard, RequestVisitPanel } from '../CareWidgets';
import {
  CARE_PATH,
  type CareCheckin,
  type CareHomeData,
  type CarePerson,
  type CareScope,
  formatDuration,
  getCareAccess,
  getCareHome,
  getCareVisit,
  getGuarded,
  patchCareGrant,
  reportCareCheckin,
} from '../careApi';
import { useCareLoad } from '../useCareLoad';

const LIVE_MS = 5_000;

interface ScopeMeta {
  key: CareScope;
  title: string;
  desc: string;
  subOf?: CareScope;
}

const SCOPE_ITEMS: ScopeMeta[] = [
  {
    key: 'view_checkin',
    title: '允许看今日报平安',
    desc: '家人能看到我今天有没有报平安，不显示实时定位',
  },
  {
    key: 'request_visit',
    title: '联系不上我时请物业上门看一眼',
    desc: '多次电话未接时，允许家人请物业值班员敲门确认平安',
  },
  {
    key: 'medication_rate',
    title: '允许看吃药完成进度',
    desc: '只显示“今日几次药、已按时吃几次”，绝不显示具体药名',
  },
  {
    key: 'medication_name',
    title: '同时允许看具体药名',
    desc: '需先开启上方「允许看吃药完成进度」；关闭吃药进度时会一并关闭药名',
    subOf: 'medication_rate',
  },
  {
    key: 'chronic',
    title: '允许看近 7 日血压/血糖平稳度',
    desc: '只展示近 7 日平稳或波动提示，方便家人日常关心',
  },
  {
    key: 'security',
    title: '允许看居家安防异常提醒',
    desc: '门磁超时未关、烟雾或燃气异常时同步提醒这位家人',
  },
];

function CareFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="r-page eg-page">
      <NavBar title={title} />
      <div className="r-scroll">
        <div className="eg-care">{children}</div>
      </div>
    </div>
  );
}

/** 家庭守护首页骨架：我的报平安卡 + 分项照护家人开关卡 + 底部访问记录入口 */
function CareSkeleton() {
  return (
    <Skeleton>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="44%" h={24} r={8} />
        <Sk w="72%" h={18} r={6} />
        <Sk w="100%" h={48} r={12} />
      </div>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="56%" h={24} r={8} />
        <Sk w="90%" h={16} r={6} />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="eg-sk-switch-row">
            <div>
              <Sk w="62%" h={18} r={6} />
              <Sk w="86%" h={14} r={6} style={{ marginTop: 6 }} />
            </div>
            <Sk w={48} h={28} r={999} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 访问记录页骨架 */
function CareAccessSkeleton() {
  return (
    <Skeleton>
      <div className="eg-care-card eg-care-skeleton">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="eg-sk-log-item">
            <Sk w="48%" h={18} r={6} />
            <Sk w="68%" h={15} r={6} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** 上门核实进度四步时间线骨架 */
function CareVisitSkeleton() {
  return (
    <Skeleton>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="52%" h={26} r={8} />
        <Sk w="38%" h={16} r={6} />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="eg-sk-step-row">
            <Sk w={28} h={28} r="50%" />
            <div style={{ flex: 1 }}>
              <Sk w="45%" h={18} r={6} />
              <Sk w="70%" h={14} r={6} style={{ marginTop: 6 }} />
            </div>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function CheckinCard({ checkin }: { checkin: CareCheckin }) {
  return (
    <>
      <strong className={checkin.state === 'reported' ? 'eg-care-ok' : undefined}>{checkin.label}</strong>
      {checkin.confirmed_at || checkin.confirmed_day ? (
        <p>最近确认 {checkin.confirmed_at ? when(checkin.confirmed_at) : checkin.confirmed_day}</p>
      ) : null}
      {checkin.source && <p>记录来源 · {checkin.source}</p>}
      {checkin.state === 'stale' && <p>上次查询 {when(checkin.updated_at)}，可稍后刷新。</p>}
    </>
  );
}

type OwnerData = NonNullable<CareHomeData['me']>;

interface PendingRevoke {
  person: CarePerson;
  scope: ScopeMeta;
  cascadeDrugName: boolean;
}

/** FE-10：老人端「分项照护授权管理」大白话开关面板 + 两级吃药联动 + 撤权底部确认抽屉 */
function OwnerCare({
  owner,
  onUpdate,
}: {
  owner: OwnerData;
  onUpdate: (update: (current: OwnerData) => OwnerData) => void;
}) {
  const toast = useToast();
  const [writing, setWriting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState<PendingRevoke | null>(null);

  const send = async <T,>(
    action: () => Promise<T>,
    update: (current: OwnerData, result: T) => OwnerData,
    success: string,
  ) => {
    setWriting(true);
    setFeedback('');
    try {
      const result = await action();
      onUpdate((current) => update(current, result));
      setFeedback(success);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '操作失败，请重试';
      setFeedback(msg);
      toast(msg, 'err');
    } finally {
      setWriting(false);
    }
  };

  const applyGrantPatch = async (person: CarePerson, scope: ScopeMeta, on: boolean, cascadeDrugName = false) => {
    setWriting(true);
    setFeedback('');
    try {
      const patch: Partial<Record<CareScope, boolean>> = { [scope.key]: on };
      if (!on && cascadeDrugName) patch.medication_name = false;
      const { person: updated, raw } = await patchCareGrant(person.id, patch);
      const isExtendedKey = scope.key !== 'view_checkin' && scope.key !== 'request_visit';
      if (isExtendedKey && !(scope.key in raw)) {
        const msg = '当前环境仅开启报平安与上门核实持久化，其余健康分项将在后端升级后保存';
        setFeedback(msg);
        toast(msg);
        return;
      }
      onUpdate((current) => ({
        ...current,
        contacts: current.contacts.map((row) => (row.id === updated.id ? updated : row)),
      }));
      setFeedback(
        on
          ? `已对${person.name}开启「${scope.title}」`
          : cascadeDrugName
            ? `已对${person.name}撤回吃药进度及具体药名查看权限`
            : `已对${person.name}撤回「${scope.title}」`,
      );
      setConfirmRevoke(null);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '保存授权失败，请重试';
      setFeedback(msg);
      toast(msg, 'err');
    } finally {
      setWriting(false);
    }
  };

  const countEnabled = (p: CarePerson) => SCOPE_ITEMS.reduce((sum, item) => sum + (p[item.key] ? 1 : 0), 0);

  return (
    <>
      <section className="eg-care-card">
        <div className="eg-care-heading">
          <HeartHandshake size={23} aria-hidden="true" />
          <h2>我的今日报平安</h2>
        </div>
        <CheckinCard checkin={owner.checkin} />
        <Button
          block
          disabled={writing}
          onClick={() =>
            void send(
              reportCareCheckin,
              (current, checkin) => ({ ...current, checkin }),
              owner.checkin.state === 'reported' ? '已更新今日报平安确认时间' : '已记录今天报平安',
            )
          }
        >
          {owner.checkin.state === 'reported' ? '今天已报平安（再点更新时间）' : '今天我很好，报个平安'}
        </Button>
      </section>

      <section className="eg-care-card">
        <div className="eg-care-heading">
          <ShieldCheck size={22} aria-hidden="true" />
          <h2>分项照护授权管理</h2>
        </div>
        <p>按每位家人独立决定能看什么；默认全部关闭，随时可撤回，撤回后立即生效。</p>

        {owner.contacts.length === 0 && (
          <Empty>
            <b>暂无可授权的家人</b>
            <p>请先在「我的家人」绑定或联系物业核验家属身份。</p>
          </Empty>
        )}

        {owner.contacts.map((person) => {
          const enabledCount = countEnabled(person);
          return (
            <fieldset key={person.id} className="eg-care-grant-card" disabled={writing}>
              <legend className="eg-grant-legend">
                <span>{person.name}</span>
                <Pill tone={enabledCount > 0 ? 'green' : 'gray'}>
                  {enabledCount > 0 ? `已开启 ${enabledCount} 项` : '全部未开启'}
                </Pill>
              </legend>

              <div className="eg-grant-list">
                {SCOPE_ITEMS.map((item) => {
                  const checked = person[item.key];
                  const lockedByParent = item.subOf ? !person[item.subOf] : false;
                  return (
                    <label
                      key={item.key}
                      className={`eg-grant-row${item.subOf ? ' sub' : ''}${lockedByParent ? ' locked' : ''}`}
                    >
                      <span className="eg-grant-copy">
                        <strong>{item.title}</strong>
                        <small>
                          {lockedByParent ? '请先开启「允许看吃药完成进度」，再决定是否公开具体药名' : item.desc}
                        </small>
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={writing || lockedByParent}
                        onChange={(event) => {
                          const on = event.target.checked;
                          if (!on) {
                            setConfirmRevoke({
                              person,
                              scope: item,
                              cascadeDrugName: item.key === 'medication_rate' && person.medication_name,
                            });
                            return;
                          }
                          void applyGrantPatch(person, item, true);
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        <p className="eg-care-feedback" role="status">
          {feedback}
        </p>
      </section>

      <Link className="eg-care-link" to={`${CARE_PATH}/access`}>
        <ClipboardList size={20} aria-hidden="true" /> 谁看过我的记录 <ArrowRight size={18} aria-hidden="true" />
      </Link>

      {confirmRevoke && (
        <div className="eg-sheet-mask on">
          <button
            type="button"
            className="eg-sheet-backdrop"
            tabIndex={-1}
            aria-label="取消撤回"
            onClick={() => !writing && setConfirmRevoke(null)}
          />
          <div className="eg-sheet" role="dialog" aria-modal="true" aria-labelledby="eg-revoke-title">
            <h3 id="eg-revoke-title">确认撤回这项授权？</h3>
            <p className="eg-sheet-desc">
              关闭后，<strong>{confirmRevoke.person.name}</strong>将立即无法查看「
              <strong>{confirmRevoke.scope.title}</strong>」
              {confirmRevoke.cascadeDrugName ? '，且「同时允许看具体药名」也会一并自动关闭' : ''}
              ，已发出的旧通知链接点开也会即时拦截。之后您随时可以重新开启。
            </p>
            <div className="eg-sheet-btns">
              <Button kind="ghost" type="button" disabled={writing} onClick={() => setConfirmRevoke(null)}>
                先保留
              </Button>
              <Button
                kind="danger"
                type="button"
                loading={writing}
                onClick={() =>
                  void applyGrantPatch(confirmRevoke.person, confirmRevoke.scope, false, confirmRevoke.cascadeDrugName)
                }
              >
                确认撤回
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function GuardedCare({ elder, onRevoked }: { elder: CarePerson; onRevoked?: () => void }) {
  const load = useCallback((signal: AbortSignal) => getGuarded(elder.id, signal), [elder.id]);
  const { data, error, errorObj, reload } = useCareLoad(load, LIVE_MS);
  const pilot = extractPilotInfo(errorObj, data);
  if (pilot) return <PilotNotice info={pilot} onRetry={reload} />;
  if (errorObj instanceof ApiError && (errorObj.status === 403 || errorObj.status === 404)) {
    clearSensitiveCache(false);
    return (
      <Empty>
        <b>守护权限已变更或收回</b>
        <p>对方已调整共享范围，当前内容与历史记录已停止展示。</p>
        {onRevoked && (
          <Button kind="ghost" onClick={onRevoked}>
            刷新列表
          </Button>
        )}
      </Empty>
    );
  }
  if (error) return <ErrorState message={`状态暂未更新。 ${error}`} onRetry={reload} />;
  if (!data) return <CareSkeleton />;
  const current = data.guarded.find((person) => person.id === elder.id);
  if (!current) {
    clearSensitiveCache(false);
    return <Empty>这份守护授权已失效</Empty>;
  }
  const reportedToday = current.view_checkin && data.checkin?.state === 'reported';
  const away = current.view_checkin && Boolean(data.checkin?.state === 'away' || data.checkin?.away);
  const brief =
    data.summary_brief ??
    buildFallbackBrief(current.name, Boolean(reportedToday), data.checkin?.confirmed_at ?? null, away, data);

  return (
    <>
      <LocalBriefCard elderName={current.name} brief={brief} />
      <GuardedHealthCards
        person={current}
        careCheckin={current.view_checkin ? data.checkin : null}
        familyCheckin={null}
        careData={data}
        onRefresh={reload}
      />
      {current.request_visit && <RequestVisitPanel elderId={elder.id} elderName={current.name} visits={data.visits} />}
    </>
  );
}

export default function CareHome() {
  const { data, error, errorObj, reload, setData } = useCareLoad(getCareHome, LIVE_MS);
  const updateOwner = (update: (current: OwnerData) => OwnerData) => {
    setData((current) => (current?.me ? { ...current, me: update(current.me) } : current));
    reload();
  };
  const [selected, setSelected] = useState<number>();
  const pilot = extractPilotInfo(errorObj, data);
  const elder = data?.guarded.find((person) => person.id === selected) ?? data?.guarded[0];
  return (
    <CareFrame title="家庭守护">
      {pilot ? (
        <PilotNotice info={pilot} onRetry={reload} />
      ) : error ? (
        <ErrorState message={`状态暂未更新。 ${error}`} onRetry={reload} />
      ) : !data ? (
        <CareSkeleton />
      ) : (
        <>
          {data.me && <OwnerCare owner={data.me} onUpdate={updateOwner} />}
          {elder && (
            <>
              {data.guarded.length > 1 && (
                <section className="eg-care-card">
                  <h2>切换守护的长辈</h2>
                  <div className="eg-care-people" role="tablist" aria-label="我守护的长辈">
                    {data.guarded.map((person) => (
                      <Button
                        key={person.id}
                        kind={person.id === elder.id ? 'primary' : 'ghost'}
                        role="tab"
                        aria-selected={person.id === elder.id}
                        onClick={() => setSelected(person.id)}
                      >
                        {person.name}
                      </Button>
                    ))}
                  </div>
                </section>
              )}
              <GuardedCare
                key={elder.id}
                elder={elder}
                onRevoked={() => {
                  setSelected(undefined);
                  reload();
                }}
              />
            </>
          )}
          {!data.me && !elder && <Empty>暂无授权家庭成员。请由长辈本人在家庭守护里开启授权。</Empty>}
        </>
      )}
    </CareFrame>
  );
}

const accessKind: Record<string, string> = {
  checkin_on: '开启报平安查看',
  checkin_off: '撤回报平安查看',
  visit_on: '允许请求上门核实',
  visit_off: '撤回请求上门核实',
  medication_rate_on: '开启吃药完成进度查看',
  medication_rate_off: '撤回吃药完成进度查看',
  medication_name_on: '开启具体药名查看',
  medication_name_off: '撤回具体药名查看',
  chronic_on: '开启近 7 日慢病趋势查看',
  chronic_off: '撤回近 7 日慢病趋势查看',
  security_on: '开启居家安防状态查看',
  security_off: '撤回居家安防状态查看',
  family_checkin: '家属查看今日平安状态',
  duty_read: '值班员查看核实工单',
  duty_assigned: '值班员接单出发',
  duty_processing: '值班员标记到达门口',
  duty_done: '值班员提交核实回执',
};

export function CareAccessPage() {
  const [before, setBefore] = useState<number | null>(null);
  const load = useCallback((signal: AbortSignal) => getCareAccess(before, signal), [before]);
  const { data, error, reload } = useCareLoad(load);
  return (
    <CareFrame title="谁看过我的记录">
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <CareAccessSkeleton />
      ) : (
        <>
          {data.items.length === 0 ? (
            <Empty>暂无访问记录</Empty>
          ) : (
            <ul className="eg-care-card eg-care-log">
              {data.items.map((item) => (
                <li key={item.id}>
                  <strong>{accessKind[item.kind] ?? '访问与授权记录'}</strong>
                  <span>
                    {item.actor} · {when(item.at)}
                  </span>
                  {item.reference && <span>{item.reference}</span>}
                </li>
              ))}
            </ul>
          )}
          <div className="eg-care-people">
            {before && (
              <Button kind="ghost" onClick={() => setBefore(null)}>
                回到最新
              </Button>
            )}
            {data.next !== null && (
              <Button kind="ghost" onClick={() => setBefore(data.next)}>
                更早记录
              </Button>
            )}
          </div>
        </>
      )}
    </CareFrame>
  );
}

/** FE-15：上门核实四步实时时间线 + 三段耗时标签 + 超时值班室直拨电话 + 绿/橙/红三类回执结果卡 */
export function CareVisitPage() {
  const { id = '' } = useParams();
  const { state } = useLocation();
  const merged = Boolean((state as { merged?: boolean } | null)?.merged);
  const load = useCallback((signal: AbortSignal) => getCareVisit(id, signal), [id]);
  const { data, error, errorObj, reload } = useCareLoad(load, LIVE_MS);
  const [fallbackPhone, setFallbackPhone] = useState('');

  useEffect(() => {
    if (!data?.waiting || data.duty_phone) return;
    let cancelled = false;
    api<{ property_phone?: string }>('/api/resident/houses/options')
      .then((res) => {
        if (!cancelled && res.property_phone) setFallbackPhone(res.property_phone);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [data?.waiting, data?.duty_phone]);

  if (errorObj instanceof ApiError && (errorObj.status === 403 || errorObj.status === 404)) {
    clearSensitiveCache(false);
    return (
      <CareFrame title="上门核实进度">
        <section className="eg-care-card">
          <Empty>
            <b>无法查看该核实单</b>
            <p>长辈已撤回上门核实授权，或该通知链接已失效，原有记录已按隐私规范停止展示。</p>
          </Empty>
          <Link className="eg-care-link muted" to={CARE_PATH}>
            返回家庭守护 <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </section>
      </CareFrame>
    );
  }

  const dutyPhone = data?.duty_phone || fallbackPhone;

  return (
    <CareFrame title="上门核实进度">
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <CareVisitSkeleton />
      ) : (
        <>
          {merged && (
            <div className="eg-merged-banner" role="status">
              <CheckCircle2 size={20} aria-hidden="true" />
              <span>已自动并入进行中的原核实单（{data.no}），值班员在同一张工单跟进，无需重复发单。</span>
            </div>
          )}

          {data.state === 'done' && data.outcome && (
            <section
              className={`eg-care-card eg-outcome-card ${data.outcome_code ?? 'safe'}`}
              aria-label="上门核实回执结果"
            >
              <div className="eg-outcome-head">
                {data.outcome_code === 'referred' ? (
                  <AlertTriangle size={26} aria-hidden="true" />
                ) : data.outcome_code === 'no_answer' ? (
                  <Clock size={26} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={26} aria-hidden="true" />
                )}
                <div>
                  <small>核实回执结果 · 工单 {data.no}</small>
                  <h2>{data.outcome}</h2>
                </div>
              </div>
              <p>
                {data.outcome_code === 'referred'
                  ? '值班员现场发现异常并已转入应急处置，请立即保持电话畅通或联系值班室核对交接情况。'
                  : data.outcome_code === 'no_answer'
                    ? '值班员已到门口多次敲门暂无人应答，建议继续电话联系确认长辈是否外出，必要时可联系物业总值班室。'
                    : '值班员已上门敲门或当面确认长辈平安，请您放心。'}
              </p>
              {data.handoff && <p className="eg-outcome-handoff">应急交接说明：{data.handoff}</p>}
              {data.backfilled && <span className="eg-backfill-tag">电梯/弱网恢复后按现场时间补录</span>}
              {data.outcome_code === 'referred' && (
                <div className="eg-visit-actions">
                  <a className="r-btn danger block" href="tel:120">
                    <PhoneCall size={18} aria-hidden="true" /> 紧急拨打 120
                  </a>
                  {dutyPhone && (
                    <a className="r-btn ghost block" href={`tel:${dutyPhone}`}>
                      <PhoneCall size={18} aria-hidden="true" /> 联系物业值班室（{dutyPhone}）
                    </a>
                  )}
                </div>
              )}
            </section>
          )}

          {data.waiting && (
            <section className="eg-care-card eg-timeout-card" role="status">
              <div className="eg-outcome-head">
                <Clock size={22} aria-hidden="true" />
                <div>
                  <h2>已超过常规接单等待时间</h2>
                  <p>系统正在自动催办或转派替班人员，您也可以直接拨打值班室电话确认。</p>
                </div>
              </div>
              {dutyPhone ? (
                <a className="r-btn primary block" href={`tel:${dutyPhone}`}>
                  <PhoneCall size={18} aria-hidden="true" /> 直拨值班室（{dutyPhone}）
                </a>
              ) : (
                <p className="eg-status-sub">请通过小区公布的物业值班电话直接联系当班人员。</p>
              )}
            </section>
          )}

          <section className="eg-care-card">
            <div className="eg-status-head">
              <h2>四步实时履约时间线</h2>
              <Pill tone={data.state === 'done' ? 'green' : data.waiting ? 'orange' : 'blue'}>{data.label}</Pill>
            </div>
            <p>工单编号：{data.no}</p>

            <ol className="eg-visit-timeline">
              {(
                [
                  {
                    key: 'pending',
                    title: '待接单 · 已提交申请',
                    at: data.created_at,
                    done: true,
                    duration: null,
                    hint: '已向楼栋当班值班员派发敲门核实工单',
                  },
                  {
                    key: 'assigned',
                    title: '已接单 · 值班员出发',
                    at: data.accepted_at,
                    done: Boolean(data.accepted_at || data.state !== 'pending'),
                    duration: data.ack_seconds !== null ? `接单耗时 ${formatDuration(data.ack_seconds)}` : null,
                    hint: data.accepted_at ? '值班员已确认接单，正前往住户门口' : '等待当班或替班值班员接单',
                  },
                  {
                    key: 'processing',
                    title: '已到场 · 现场敲门核实',
                    at: data.arrived_at,
                    done: Boolean(data.arrived_at || data.state === 'processing' || data.state === 'done'),
                    duration: data.arrive_seconds !== null ? `到场耗时 ${formatDuration(data.arrive_seconds)}` : null,
                    hint: data.arrived_at ? '值班员已到达房门外进行核实' : '接单后前往门口打卡',
                  },
                  {
                    key: 'done',
                    title: '已回执 · 核实结果反馈',
                    at: data.replied_at,
                    done: data.state === 'done',
                    duration:
                      data.complete_seconds !== null ? `核实耗时 ${formatDuration(data.complete_seconds)}` : null,
                    hint: data.outcome ? `回执结果：${data.outcome}` : '现场核实完成后立即回传结果',
                  },
                ] as const
              ).map((step, idx) => (
                <li key={step.key} className={step.done ? 'done' : ''}>
                  <span className="eg-tl-dot">{step.done ? <Check size={14} strokeWidth={3} /> : idx + 1}</span>
                  <div className="eg-tl-body">
                    <div className="eg-tl-head">
                      <strong>{step.title}</strong>
                      {step.at && <time dateTime={step.at}>{when(step.at)}</time>}
                    </div>
                    <p>{step.hint}</p>
                    <div className="eg-tl-tags">
                      {step.duration && <span className="eg-tl-dur">{step.duration}</span>}
                      {step.key === 'done' && data.backfilled && <span className="eg-backfill-tag">弱网恢复补录</span>}
                    </div>
                  </div>
                </li>
              ))}
            </ol>

            <Link className="eg-care-link muted" to={CARE_PATH}>
              返回家庭守护 <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </section>
        </>
      )}
    </CareFrame>
  );
}
