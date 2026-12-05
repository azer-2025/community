import { RefreshCw } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, clearSensitiveCache, tokenStore } from '../../../api/client';
import {
  ApGroup,
  ApRow,
  Button,
  Empty,
  ErrorState,
  extractPilotInfo,
  NavBar,
  PilotNotice,
  Sk,
  Skeleton,
} from '../../../components';
import { type FamilyCheckin, type FamilyCheckinList, getFamilyCheckins } from '../../bind/familyApi';
import { FAMILY_PATH, LOGIN_PATH } from '../../bind/flow';
import { buildFallbackBrief, GuardedHealthCards, LocalBriefCard, RequestVisitPanel } from '../CareWidgets';
import { CARE_PATH, type CareHomeData, type CarePerson, FAMILY_CARE_PATH, getCareHome, getGuarded } from '../careApi';
import { useCareLoad } from '../useCareLoad';

const LIVE_MS = 5_000;

interface MergedElderEntry {
  key: string;
  name: string;
  carePerson: CarePerson | null;
  familyCheckin: FamilyCheckin | null;
}

interface CombinedOverview {
  checkins: FamilyCheckinList;
  careHome: CareHomeData | null;
}

async function loadCombinedOverview(signal: AbortSignal): Promise<CombinedOverview> {
  const [checkinsResult, careResult] = await Promise.allSettled([getFamilyCheckins(signal), getCareHome(signal)]);

  if (checkinsResult.status === 'rejected') {
    throw checkinsResult.reason;
  }

  let careHome: CareHomeData | null = null;
  if (careResult.status === 'fulfilled') {
    careHome = careResult.value;
  } else if (careResult.reason instanceof ApiError) {
    if (careResult.reason.status !== 404 && careResult.reason.status !== 403) {
      throw careResult.reason;
    }
  }

  return { checkins: checkinsResult.value, careHome };
}

function mergeEntries(data: CombinedOverview): MergedElderEntry[] {
  const entries: MergedElderEntry[] = [];
  const usedCheckinIds = new Set<string>();

  for (const person of data.careHome?.guarded ?? []) {
    const matched =
      data.checkins.items.find((it) => it.elder_id === person.id) ??
      data.checkins.items.find((it) => !usedCheckinIds.has(it.id) && it.name === person.name) ??
      null;
    if (matched) usedCheckinIds.add(matched.id);
    entries.push({
      key: `elder-${person.id}`,
      name: person.name,
      carePerson: person,
      familyCheckin: matched,
    });
  }

  for (const item of data.checkins.items) {
    if (usedCheckinIds.has(item.id)) continue;
    entries.push({
      key: `inv-${item.id}`,
      name: item.name,
      carePerson: null,
      familyCheckin: item,
    });
  }

  return entries;
}

function FamilyHomeSkeleton() {
  return (
    <Skeleton>
      <div className="eg-elder-switcher">
        <Sk w={88} h={38} r={999} />
        <Sk w={88} h={38} r={999} />
      </div>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="62%" h={22} r={999} />
        <Sk w="96%" h={18} r={6} />
        <Sk w="74%" h={18} r={6} />
      </div>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="44%" h={22} r={8} />
        <Sk w="68%" h={18} r={6} />
        <Sk w="100%" h={46} r={23} />
      </div>
    </Skeleton>
  );
}

function FocusedElderSheet({ entry, onReloadOverview }: { entry: MergedElderEntry; onReloadOverview: () => void }) {
  const elderId = entry.carePerson?.id ?? null;
  const loadGuarded = useCallback(
    (signal: AbortSignal) =>
      elderId !== null ? getGuarded(elderId, signal) : Promise.resolve<CareHomeData | null>(null),
    [elderId],
  );
  const {
    data: guardedData,
    errorObj,
    reload: reloadGuarded,
  } = useCareLoad(loadGuarded, elderId !== null ? LIVE_MS : 0);

  const handleRefresh = () => {
    reloadGuarded();
    onReloadOverview();
  };

  if (elderId !== null && errorObj instanceof ApiError && (errorObj.status === 403 || errorObj.status === 404)) {
    clearSensitiveCache(false);
    if (!entry.familyCheckin) {
      return (
        <Empty>
          <b>守护权限已变更或收回</b>
          <p>长辈已调整共享范围，当前内容不再展示。</p>
          <Button kind="ghost" onClick={onReloadOverview}>
            刷新列表
          </Button>
        </Empty>
      );
    }
  }

  const livePerson = elderId !== null ? (guardedData?.guarded.find((p) => p.id === elderId) ?? entry.carePerson) : null;
  const careCheckin = livePerson?.view_checkin ? (guardedData?.checkin ?? null) : null;
  const reportedToday = Boolean(careCheckin?.state === 'reported' || entry.familyCheckin?.reported_today);
  const away = Boolean(
    careCheckin?.state === 'away' ||
      careCheckin?.away ||
      entry.familyCheckin?.away ||
      entry.familyCheckin?.reminder_status === 'away',
  );
  const lastAt = careCheckin?.confirmed_at ?? entry.familyCheckin?.last_checkin_at ?? null;
  const brief = guardedData?.summary_brief ?? buildFallbackBrief(entry.name, reportedToday, lastAt, away, guardedData);

  return (
    <>
      <LocalBriefCard elderName={entry.name} brief={brief} />
      <GuardedHealthCards
        person={livePerson}
        careCheckin={careCheckin}
        familyCheckin={entry.familyCheckin}
        careData={guardedData ?? null}
        onRefresh={handleRefresh}
      />
      {livePerson?.request_visit && guardedData && (
        <RequestVisitPanel elderId={livePerson.id} elderName={entry.name} visits={guardedData.visits} />
      )}
    </>
  );
}

function AuthedFamilyHome() {
  const navigate = useNavigate();
  const { data, error, errorObj, reload } = useCareLoad(loadCombinedOverview, LIVE_MS);
  const [selectedKey, setSelectedKey] = useState<string>();
  const pilot = extractPilotInfo(errorObj, data?.checkins);
  const entries = data ? mergeEntries(data) : [];
  const active = entries.find((item) => item.key === selectedKey) ?? entries[0] ?? null;

  return (
    <div className="r-page eg-page">
      <NavBar
        title="家庭守护"
        right={
          <button type="button" onClick={reload} disabled={!data && !error} aria-label="刷新平安状态">
            <RefreshCw size={15} aria-hidden="true" />
            刷新
          </button>
        }
      />
      <div className="r-scroll">
        <div className="eg-care">
          <p className="eg-header-sub">父母今日平安一页纸 · 仅展示长辈主动授权的分项状态</p>

          {pilot ? (
            <PilotNotice info={pilot} onRetry={reload} />
          ) : error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !data ? (
            <FamilyHomeSkeleton />
          ) : entries.length === 0 ? (
            <Empty>
              <b>暂无长辈共享守护状态</b>
              <p>请让父母或长辈在「我的家人」或「家庭守护」里邀请您并开启需要共享的分项。</p>
            </Empty>
          ) : (
            <>
              <div className="eg-elder-switcher" role="tablist" aria-label="切换查看的长辈">
                {entries.map((entry) => {
                  const selected = entry.key === active?.key;
                  const isAway = Boolean(entry.familyCheckin?.away || entry.familyCheckin?.reminder_status === 'away');
                  const isReported = Boolean(entry.familyCheckin?.reported_today);
                  const dotClass = isAway ? 'away' : isReported ? 'ok' : 'wait';
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={`eg-elder-tab${selected ? ' on' : ''}`}
                      onClick={() => setSelectedKey(entry.key)}
                    >
                      <span className={`eg-elder-dot ${dotClass}`} aria-hidden="true" />
                      <span>{entry.name}</span>
                    </button>
                  );
                })}
              </div>

              {active && <FocusedElderSheet key={active.key} entry={active} onReloadOverview={reload} />}
            </>
          )}

          <ApGroup className="eg-edge-group" title="关联与授权">
            <ApRow
              emoji="👨‍👩‍👧"
              color="#007aff"
              title="我的家人与邀请"
              sub="管理跨户或同住家人绑定关系"
              arrow
              onClick={() => navigate(FAMILY_PATH)}
            />
            {data?.careHome?.me && (
              <ApRow
                emoji="🛡️"
                color="#34c759"
                title="管理我自己的分项授权"
                sub="决定家人能看哪些健康与安防状态"
                arrow
                onClick={() => navigate(CARE_PATH)}
              />
            )}
          </ApGroup>
        </div>
      </div>
    </div>
  );
}

export default function FamilyHome() {
  if (tokenStore.get()) return <AuthedFamilyHome />;
  return (
    <div className="r-page eg-page">
      <NavBar title="家庭守护" />
      <div className="r-scroll">
        <div className="eg-care">
          <div className="eg-care-card">
            <h2>登录后查看父母今日平安</h2>
            <p>实名绑定房屋或接受家人邀请后，可在此查看长辈授权的今日报平安与分项健康状态。</p>
            <Link className="r-btn primary block" to={`${LOGIN_PATH}?next=${encodeURIComponent(FAMILY_CARE_PATH)}`}>
              居民登录
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
