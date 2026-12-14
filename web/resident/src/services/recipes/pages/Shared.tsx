import { ChevronRight, ListChecks, RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import {
  BASE,
  getFridge,
  getLatest,
  getMembers,
  getMeta,
  type MealKey,
  makePlan,
  type Plan,
  todayCn,
  weekday,
} from '../api';

/** 家人、冰箱两格 emoji 方块的底色 */
const GREEN = '#1f7a36';

const MEALS: MealKey[] = ['breakfast', 'lunch', 'dinner'];
const MEAL_NAMES: Record<MealKey, string> = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐' };

/** 营养菜谱首页：家人、冰箱两个入口；这周菜谱按天看，点菜看做法；采购清单；重新排。 */
export default function Home() {
  const toast = useToast();
  const navigate = useNavigate();
  const [members, reloadM, errM] = useLoad(getMembers);
  const [fridge, reloadF, errF] = useLoad(getFridge);
  const [latest, reloadP, errP] = useLoad(getLatest);
  const [meta] = useLoad(getMeta);
  const [fresh, setFresh] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const plan = fresh ?? latest?.plan ?? null;
  const error = errM || errF || errP;

  const run = () => {
    setBusy(true);
    makePlan()
      .then((p) => {
        setFresh(p);
        toast('排好了');
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };

  const needs = [...new Set((members ?? []).flatMap((m) => m.condition_names))];
  return (
    <div className="r-page rc-page">
      <NavBar
        title="智能菜谱"
        right={
          <Link className="rc-my-nav" to={`${BASE}/mine`}>
            我的菜谱
          </Link>
        }
      />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadM();
            reloadF();
            reloadP();
          }}
        />
      ) : !members || !fridge || !latest ? (
        <HomeSkeleton />
      ) : (
        <>
          <div className="r-scroll rc-scroll">
            <div className="rc-tiles">
              <Link to={`${BASE}/family`} className="rc-tile">
                <Emoji e="👨‍👩‍👧" size={21} tile={40} color={GREEN} />
                <b>家人 {members.length} 位</b>
                <small>{needs.length ? needs.join('、') : '登记一下谁要注意什么'}</small>
              </Link>
              <Link to={`${BASE}/fridge`} className="rc-tile">
                <Emoji e="🥬" size={21} tile={40} color={GREEN} />
                <b>冰箱 {fridge.length} 样</b>
                <small>{fridge.length ? fridge.map((f) => f.name).join('、') : '拍一张冰箱照片就能认'}</small>
              </Link>
            </div>
            {plan ? (
              <PlanView plan={plan} />
            ) : busy ? (
              <div className="r-card rc-wait">
                <span className="r-spinner" />
                AI 正在按家人情况排一周菜谱，二三十秒…
              </div>
            ) : (
              <div className="r-card">
                <div className="rc-title">还没排过菜谱</div>
                <p className="rc-text">
                  先登记家人的情况（高血压少盐、糖尿病控糖、孩子过敏……）和冰箱里有什么，AI
                  排一周早中晚，并列出还要买的菜。
                </p>
              </div>
            )}
            <p className="rc-note">{meta?.disclaimer ?? '菜谱仅供参考，不替代医生和营养师的饮食建议'}</p>
          </div>
          <div className="rc-actions">
            {plan && (
              <Button kind="ghost" disabled={busy} onClick={() => navigate(`${BASE}/shopping/${plan.id}`)}>
                <ListChecks size={20} />
                采购清单
              </Button>
            )}
            <Button loading={busy} onClick={run}>
              {plan ? <RefreshCw size={18} /> : <Sparkles size={18} />}
              {busy ? '正在排…' : plan ? '重新排一周' : '排一周菜谱'}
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
      <div className="rc-days">
        {plan.days.map((d, n) => {
          const { w, md } = weekday(d.date);
          return (
            <button key={d.date} type="button" aria-pressed={n === i} onClick={() => setI(n)}>
              <b>{d.date === today ? '今天' : w}</b>
              {md}
            </button>
          );
        })}
      </div>
      <div className="r-card">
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

/** 菜谱首页：家人、冰箱两格（emoji 方块照常，几位几样和名单画灰）、这一周说明卡、七天日期条、早中晚三顿的菜（胶囊）、底部两个按钮 */
function HomeSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll rc-scroll">
        <div className="rc-tiles">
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
