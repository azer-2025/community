import { Check, CircleCheck, Package, Store as StoreIcon, UsersRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { getStaff } from '../api/merchant';
import { getProducts } from '../api/shop';
import { useHome } from './home';
import { TONE, tone } from './ui';
import './biz.css';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/** 开张三步 */
const STEPS = [
  {
    key: 'store',
    name: '确认门店信息',
    hint: '店名、地址、营业时间居民都看得到',
    icon: StoreIcon,
    to: '/stores',
    color: TONE.teal,
  },
  { key: 'goods', name: '录三样商品', hint: '有商品居民才能下单', icon: Package, to: '/products', color: TONE.yellow },
  {
    key: 'staff',
    name: '加一个店员',
    hint: '店员能接单，看不到钱和设置',
    icon: UsersRound,
    to: '/stores',
    color: TONE.pink,
  },
] as const;

type StepKey = (typeof STEPS)[number]['key'];

/** 查到的现状：null 表示还没查完或查失败（这时不显示引导，宁可少教一次，也不要有经验的商户面前摆新手引导） */
interface Facts {
  goods: number;
  clerks: number;
}

/**
 * 开张引导（B，docs/dev-mode-off-checklist.md「页面全空」）：新商户第一次登录时页面上什么都没有，容易以为系统坏了。
 * 这里把「门店、商品、店员」三步摆出来，做完的打勾；三步都做完、或者本来就在正常经营的商户，不显示。
 *
 * 只在店长身上显示，且只查一次（进经营页时）。查不出来就整块不显示。
 */
export function Onboarding() {
  const { me, owner } = useHome();
  const nav = useNavigate();
  const store = me.merchant.store_list[0];
  // 商户还没通过审核：商品、店员这些接口一律 403，引导点进去也是碰壁，不如不显示
  const usable = me.merchant.usable;
  const [facts, setFacts] = useState<Facts | null>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (!owner || !store || !usable) return;
    let alive = true;
    Promise.all([
      getProducts(store.id).then(
        (rows) => rows.length,
        () => null,
      ),
      getStaff().then(
        (d) => d.users.filter((u) => u.role === 'clerk' && u.active).length,
        () => null,
      ),
    ]).then(([goods, clerks]) => {
      if (alive && goods !== null && clerks !== null) setFacts({ goods, clerks });
    });
    return () => {
      alive = false;
    };
  }, [owner, store?.id, usable]);

  if (!owner || !store || !usable || !facts || closed) return null;

  const done: Record<StepKey, boolean> = {
    // 门店是申请入驻时就建好的，地址和营业时间都填了才算确认过
    store: !!(store.address && store.hours),
    goods: facts.goods >= 3,
    staff: facts.clerks >= 1,
  };
  const doneCount = STEPS.filter((s) => done[s.key]).length;
  // 三步都做完了、或者明显已经在正常经营（有商品也有店员）：不再显示
  if (doneCount === STEPS.length || (facts.goods >= 3 && facts.clerks >= 1)) return null;

  return (
    <section className="mc-onboard">
      <div className="mc-onboard-h">
        <div>
          <b>把店开起来</b>
          <small>{doneCount > 0 ? `已完成 ${doneCount}/${STEPS.length} 步` : '按下面三步准备好，居民就能下单了'}</small>
        </div>
        <button className="mc-onboard-x" onClick={() => setClosed(true)} aria-label="先不看了">
          先不看
        </button>
      </div>
      <ol className="mc-onboard-l">
        {STEPS.map((s, i) => {
          const ok = done[s.key];
          return (
            <li key={s.key}>
              <button className={`mc-onboard-i${ok ? ' done' : ''}`} onClick={() => nav(s.to)}>
                <span className="mc-onboard-n" style={ok ? undefined : tone(s.color)}>
                  {ok ? <CircleCheck size={19} /> : <s.icon size={19} />}
                </span>
                <span className="mc-onboard-t">
                  <b>
                    {i + 1}. {s.name}
                  </b>
                  <small>{s.hint}</small>
                </span>
                {ok ? (
                  <span className="mc-onboard-ok">
                    <Check size={15} />
                    已完成
                  </span>
                ) : (
                  <span className="mc-onboard-go">去设置</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mc-onboard-foot">弄好以后，居民在「周边好店」就能看到这家店、下单，订单会出现在「接单管理」里。</p>
    </section>
  );
}
