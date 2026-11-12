import { ChevronRight, HandCoins } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, Loading, NavBar } from '../../../components';
import { listOpcPolicies, type OpcPolicy } from '../opc-api';

/**
 * 扶持政策：惠民政策库里和开一人公司有关的（创业补贴、灵活就业、技能提升，rules/opc.py 的 POLICY_WORDS），
 * 点进去是惠民政策的详情页（条件比对、材料清单、协助填表都在那边）。
 */
export default function Policies() {
  const [list, setList] = useState<OpcPolicy[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    listOpcPolicies().then(setList, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  return (
    <div className="r-page op-page">
      <NavBar title="扶持政策" />
      <div className="r-scroll">
        <section className="op-policy-hero">
          <HandCoins size={26} />
          <div>
            <h2>开一人公司，这些钱可以申请</h2>
            <p>从社区惠民政策库里挑出来的，点进去看条件、要带的材料，还能帮你填表。</p>
          </div>
        </section>
        {error && <ErrorState message={error} onRetry={load} />}
        {!list && !error && <Loading />}
        {list?.length === 0 && <p className="cm-empty">政策库里暂时没有对得上的，有新政策会推给你</p>}
        <div className="op-list">
          {list?.map((p, i) => (
            <button
              key={p.code}
              type="button"
              className="op-policy"
              style={{ '--i': i } as React.CSSProperties}
              onClick={() => nav(`/s/policy/p/${p.code}`)}
            >
              <div>
                <span className="op-kind">{p.topic}</span>
                <h3>{p.name}</h3>
                <p>{p.summary}</p>
              </div>
              <div className="op-policy-amt">
                {p.amount ? (
                  <>
                    <b>{p.amount.toLocaleString()}</b>
                    <small>元{p.payout && ` · ${p.payout}`}</small>
                  </>
                ) : (
                  <small>{p.payout || '看详情'}</small>
                )}
              </div>
              <ChevronRight size={18} className="op-policy-go" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
