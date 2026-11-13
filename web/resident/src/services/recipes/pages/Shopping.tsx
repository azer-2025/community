import { Check, Store } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Empty, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { getPlan, type Plan, setBought } from '../api';

/** 采购清单：这周还要买的，买了就勾上；「去周边好店买」跳到周边好店，在那里选店下单。 */
export default function Shopping() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [loaded, reload, error] = useLoad(() => getPlan(id), [id]);
  const [plan, setPlan] = useState<Plan>();
  const p = plan ?? loaded;

  const toggle = (name: string) => {
    if (!p) return;
    const bought = p.shopping.filter((s) => (s.name === name ? !s.bought : s.bought)).map((s) => s.name);
    setPlan({ ...p, shopping: p.shopping.map((s) => (s.name === name ? { ...s, bought: !s.bought } : s)) });
    setBought(p.id, bought).then(setPlan, (e: Error) => {
      toast(e.message, 'err');
      setPlan(undefined);
      reload();
    });
  };
  const left = p ? p.shopping.filter((s) => !s.bought) : [];
  const copy = () => {
    const text = left.map((s) => `${s.name}${s.amount ? ` ${s.amount}` : ''}`).join('、');
    navigator.clipboard?.writeText(text).then(
      () => toast('清单复制好了，到店里可以对着买'),
      () => toast('复制没成功，可以截个图', 'err'),
    );
  };

  return (
    <div className="r-page rc-page">
      <NavBar title="采购清单" />
      <div className="r-scroll rc-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !p ? (
          <Loading />
        ) : p.shopping.length === 0 ? (
          <Empty>冰箱里的就够这周吃了，不用另买</Empty>
        ) : (
          <>
            <p className="rc-note">
              这周菜谱还要买 {p.shopping.length} 样，还剩 {left.length} 样没买。同户家人勾的这里也能看到。
            </p>
            <div className="rc-list">
              {p.shopping.map((s) => (
                <div key={s.name} className={`rc-row${s.bought ? ' done' : ''}`}>
                  <button type="button" className="rc-rowbtn" onClick={() => toggle(s.name)}>
                    <span className={`rc-check${s.bought ? ' on' : ''}`}>{s.bought && <Check size={14} />}</span>
                    <span className="rc-row-main">
                      <b>{s.name}</b>
                      {s.amount && <small>{s.amount}</small>}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {p && p.shopping.length > 0 && (
        <div className="rc-actions">
          <Button kind="ghost" disabled={!left.length} onClick={copy}>
            复制清单
          </Button>
          <Button onClick={() => navigate(p.shop_link)}>
            <Store size={18} />
            去周边好店买
          </Button>
        </div>
      )}
    </div>
  );
}
