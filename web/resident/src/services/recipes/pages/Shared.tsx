import { ChevronRight, ListChecks, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  SkText,
  useLoad,
} from '../../../components';
import { BASE, getLatest, getMembers, getMeta, type MealKey, type Plan, todayCn, weekday } from '../api';

/** 家人 emoji 方块的底色 */
const GREEN = '#1f7a36';

const MEALS: MealKey[] = ['breakfast', 'lunch', 'dinner'];
const MEAL_NAMES: Record<MealKey, string> = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐' };

/** 保留的整户周菜谱：家人入口；这周菜谱按天看，点菜看做法；采购清单；重新排。 */
export default function Shared() {
  const navigate = useNavigate();
  const [members, reloadM, errM] = useLoad(getMembers);
  const [latest, reloadP, errP] = useLoad(getLatest);
  const [meta] = useLoad(getMeta);
  const plan = latest?.plan ?? null;
  const error = errM || errP;

  const needs = [...new Set((members ?? []).flatMap((m) => m.condition_names))];
  return (
    <div className="r-page rc-page">
      <NavBar title="全家周菜谱" />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadM();
            reloadP();
          }}
        />
      ) : !members || !latest ? (
        <HomeSkeleton />
      ) : (
        <>
          <div className="r-scroll rc-scroll">
            <p className="rc-note">同户共享的旧版周菜谱，不使用智能菜谱的临时设置。旧菜谱无标准份量，不估算营养。</p>
            <div className="rc-tiles rc-tiles-single">
              <Link to={`${BASE}/family`} className="rc-tile">
                <Emoji e="👨‍👩‍👧" size={21} tile={40} color={GREEN} />
                <b>家人 {members.length} 位</b>
                <small>{needs.length ? needs.join('、') : '登记一下谁要注意什么'}</small>
              </Link>
            </div>
            {plan ? (
              <PlanView plan={plan} />
            ) : (
              <div className="r-card">
                <div className="rc-title">还没排过菜谱</div>
                <p className="rc-text">可回到智能菜谱按家庭成员和忌口生成一周计划。</p>
              </div>
            )}
            <p className="rc-note">{meta?.disclaimer ?? '菜谱仅供参考，不替代医生和营养师的饮食建议'}</p>
          </div>
          <div className="rc-actions">
            {plan && (
              <Button kind="ghost" onClick={() => navigate(`${BASE}/shopping/${plan.id}`)}>
                <ListChecks size={20} />
                采购清单
              </Button>
            )}
            <Button onClick={() => navigate(`${BASE}/week`)}>
              <Sparkles size={18} />
              去生成一周菜谱
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function PlanView({ plan }: { plan: Plan }) {
  const today = todayCn();
  const start = Math.max(
    0,
    plan.days.findIndex((d) => d.date === today),
  );
  const [i, setI] = useState(start);
  const day = plan.days[i];
  return (
    <>
      <div className="r-card">
        <div className="rc-title">
          <span>这一周怎么吃</span>
          <Pill tone="blue">{plan.label}</Pill>
        </div>
        <p className="rc-text">{plan.note || '按家人的情况排的家常菜。'}</p>
      </div>
      <div style={{ margin: '12px 0' }}>
        <AppleChipGroup
          options={plan.days.map((d, n) => {
            const { w, md } = weekday(d.date);
            return { value: String(n), label: `${d.date === today ? '今天' : w} ${md}` };
          })}
          value={String(i)}
          onChange={(v) => setI(Number(v))}
          ariaLabel="选择日期"
          variant="chips"
          layout="scroll"
        />
      </div>
      <div key={day.date} className="r-card ap-pane-enter">
        {MEALS.map((meal) => (
          <div key={meal} className="rc-meal">
            <h3>{MEAL_NAMES[meal]}</h3>
            <div className="rc-dishes">
              {day[meal].map((name) => (
                <Link
                  key={name}
                  className="rc-dish"
                  to={`${BASE}/plan/${plan.id}/dish?name=${encodeURIComponent(name)}`}
                >
                  {name}
                  <ChevronRight size={16} />
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** 菜谱首页：家人（emoji 方块照常，几位几样和名单画灰）、这一周说明卡、七天日期条、早中晚三顿的菜（胶囊）、底部两个按钮 */
function HomeSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll rc-scroll">
        <div className="rc-tiles rc-tiles-single">
          {['👨‍👩‍👧', '🥬'].map((e) => (
            <div key={e} className="rc-tile">
              <Emoji e={e} size={21} tile={40} color={GREEN} />
              <Sk w="62%" h={17} r={6} style={{ margin: '3px 0' }} />
              <Sk w="84%" h={12} />
            </div>
          ))}
        </div>
        <div className="r-card">
          <div className="rc-title">
            <Sk w={120} h={17} r={6} />
            <Sk w={56} h={22} r={11} />
          </div>
          <SkText widths={['94%', '90%', '72%']} size={15} gap={10} style={{ paddingTop: 4 }} />
        </div>
        <div className="rc-days rc-sk-days">
          {[1, 2, 3, 4, 5, 6, 7].map((k) => (
            <Sk key={k} w={52} h={52} r={12} />
          ))}
        </div>
        <div className="r-card">
          {(
            [
              ['早餐', [76, 92]],
              ['午餐', [104, 88, 76]],
              ['晚餐', [92, 104]],
            ] as const
          ).map(([meal, dishes]) => (
            <div key={meal} className="rc-meal">
              <h3>{meal}</h3>
              <div className="rc-dishes">
                {dishes.map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
                  <Sk key={i} w={w} h={38} r={19} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </Skeleton>
      <div className="rc-actions">
        <Sk h={44} r={12} style={{ flex: 1 }} />
        <Sk h={44} r={12} style={{ flex: 1 }} />
      </div>
    </>
  );
}
