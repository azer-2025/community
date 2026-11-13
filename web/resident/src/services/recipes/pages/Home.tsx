import { ChevronRight, ListChecks, RefreshCw, Refrigerator, Sparkles, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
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
      <NavBar title="营养菜谱" />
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
        <Loading />
      ) : (
        <>
          <div className="r-scroll rc-scroll">
            <div className="rc-tiles">
              <Link to={`${BASE}/family`} className="rc-tile">
                <Users size={22} />
                <b>家人 {members.length} 位</b>
                <small>{needs.length ? needs.join('、') : '登记一下谁要注意什么'}</small>
              </Link>
              <Link to={`${BASE}/fridge`} className="rc-tile">
                <Refrigerator size={22} />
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
