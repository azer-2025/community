import { ArrowUp, ShieldAlert, TriangleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { api } from '../../api/client';
import type { AgentDetail, TestResult } from '../../api/types';
import { Card, Empty, useToast } from '../../components/ui';

const SAMPLES: Record<string, string[]> = {
  repair: ['厨房水管漏水了怎么报修', '报修多久能上门', '马桶堵了物业管不管', '你们修不好我要找媒体曝光'],
  elder: ['长者食堂可以送餐吗', '我妈一个人住能装呼救器吗', '高龄津贴每月多少钱'],
  policy: ['高龄津贴现在多少钱一个月', '加装电梯有补贴吗', '我家拆迁补偿款太少了', '居委会能开无犯罪证明吗'],
  council: ['维修资金怎么用要谁同意', '业主大会什么时候开'],
  notice: ['帮我写一条停水通知'],
  grid: ['查一下 3 栋 1 单元 1201 住户', '他家电话是多少'],
  fee: ['物业费多少钱一平方', '物业费交不起会停水停电吗', '我就是不交物业费'],
  fraud: ['接到说我涉嫌洗钱的电话怎么办', '养老公寓投资靠谱吗'],
};

interface Turn {
  id: number;
  q: string;
  r?: TestResult;
  err?: string;
}

/** 测试面板：模拟居民提问，看回答、命中规则、检索到的资料。不用跑到 C 端测。 */
export default function TestTab({ agent: a }: { agent: AgentDetail }) {
  const [version, setVersion] = useState(a.versions[0]?.id ?? 0);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const toast = useToast();
  const busy = turns.some((t) => !t.r && !t.err);
  const ask = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    const id = Date.now();
    setTurns((l) => [{ id, q: question }, ...l]);
    setQ('');
    try {
      const r = await api<TestResult>(`/api/agents/${a.id}/test`, {
        method: 'POST',
        json: { question, version_id: version },
      });
      setTurns((l) => l.map((t) => (t.id === id ? { ...t, r } : t)));
    } catch (e) {
      const msg = e instanceof Error ? e.message : '测试失败';
      setTurns((l) => l.map((t) => (t.id === id ? { ...t, err: msg } : t)));
      toast(msg, true);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask(q);
  };
  const v = a.versions.find((x) => x.id === version);
  return (
    <div className="grid g-2-1">
      <Card title="模拟提问">
        <form className="row" onSubmit={submit}>
          <select
            className="select w-auto"
            value={version}
            onChange={(e) => setVersion(Number(e.target.value))}
            aria-label="测试版本"
          >
            {a.versions.map((x) => (
              <option key={x.id} value={x.id}>
                v{x.number}
                {x.current ? '（生效中）' : x.published_at ? '' : '（未发布）'}
              </option>
            ))}
          </select>
          <input className="input" placeholder="以居民身份问一句…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn primary" disabled={busy || !q.trim()} aria-label="发送">
            <ArrowUp size={16} />
          </button>
        </form>
        <div className="chips" style={{ marginTop: 12 }}>
          {(SAMPLES[a.scene] ?? []).map((s) => (
            <button key={s} className="chip" disabled={busy} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
        <div className="stack" style={{ marginTop: 18, gap: 14 }}>
          {turns.length === 0 && <Empty>点上面的例子，或输入一个问题试试</Empty>}
          {turns.map((t) => (
            <div key={t.id} className="card" style={{ padding: 14 }}>
              <div className="row">
                <span className="tag soft">居民</span>
                <b>{t.q}</b>
              </div>
              {!t.r && !t.err && <div className="spinner" style={{ marginTop: 12 }} />}
              {t.err && (
                <p className="danger-text" style={{ marginTop: 10 }}>
                  {t.err}
                </p>
              )}
              {t.r && (
                <>
                  <div className="row" style={{ marginTop: 10, alignItems: 'flex-start' }}>
                    <span className="tag solid">v{t.r.version}</span>
                    <p className="pre grow">{t.r.answer}</p>
                  </div>
                  <div className="row wrap" style={{ marginTop: 10 }}>
                    <span
                      className={`tag ${t.r.outcome === 'answered' ? '' : t.r.outcome === 'failed' ? 'dim' : 'soft'}`}
                    >
                      {t.r.outcome_name}
                    </span>
                    {t.r.trace.rules.map((r) => (
                      <span key={r.id} className="tag danger">
                        <ShieldAlert size={12} /> {r.name} · {r.action}
                      </span>
                    ))}
                    <span className="tag dim">{t.r.trace.mode === 'model' ? '模型回答' : '检索模拟（未接模型）'}</span>
                  </div>
                  {t.r.trace.warning && (
                    <div className="notice-bar danger" style={{ marginTop: 10 }}>
                      <TriangleAlert size={15} />
                      {t.r.trace.warning}
                    </div>
                  )}
                  {t.r.trace.sources.length > 0 && (
                    <details style={{ marginTop: 10 }}>
                      <summary className="muted small" style={{ cursor: 'pointer' }}>
                        检索到 {t.r.trace.sources.length} 条资料
                      </summary>
                      <ul className="list" style={{ marginTop: 6 }}>
                        {t.r.trace.sources.map((s) => (
                          <li
                            key={`${s.type}${s.id}${s.text.slice(0, 8)}`}
                            style={{ padding: '8px 0', alignItems: 'flex-start' }}
                          >
                            <span className="tag">{s.type === 'qa' ? '问答' : '文档'}</span>
                            <div className="li-main">
                              <div className="small">
                                <b>{s.title}</b> · 相似度 {(s.score * 100).toFixed(0)}%
                                {s.status === 'expired' ? ' · 已过期' : ''}
                              </div>
                              <div className="small muted" style={{ whiteSpace: 'normal' }}>
                                {s.text}
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card title={`v${v?.number ?? '-'} 的配置`}>
        <div className="section-title">欢迎语</div>
        <p className="sub">{v?.welcome || '—'}</p>
        <div className="section-title">兜底话术</div>
        <p className="sub">{v?.fallback}</p>
        <div className="section-title">提示词</div>
        <p className="sub pre small">{v?.prompt}</p>
        <p className="muted small" style={{ marginTop: 16 }}>
          没接大模型时，测试面板按「风险规则 → 标准问答 / 知识库检索 →
          兜底话术」的顺序回答，结果和线上口径一致；配好模型密钥后改由模型依据检索到的资料回答。
        </p>
      </Card>
    </div>
  );
}
