import { Lightbulb, Search, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { explain, explainPage, type Explain as Item } from '../api';
import { isLocked, useClock } from '../clock';

/** 知识点讲解（B5-46）：按年级推荐、错题本里的知识点，或者自己输入；成长伙伴按孩子的年级讲。 */
export default function Explain() {
  const toast = useToast();
  const { refresh } = useClock();
  const [params] = useSearchParams();
  const [page, reload, error] = useLoad(explainPage);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState('');
  const [shown, setShown] = useState<Item | null>(null);
  const asked = useRef(false);

  const ask = async (t: string) => {
    if (!t.trim() || busy) return;
    setBusy(t);
    setShown(null);
    try {
      setShown(await explain(t.trim()));
      setTopic('');
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 从错题本点过来（?topic=）时只自动讲一次
  useEffect(() => {
    const t = params.get('topic');
    if (t && !asked.current) {
      asked.current = true;
      ask(t);
    }
  }, []);

  return (
    <div className="r-page">
      <NavBar title="讲讲知识点" />
      <div className="r-scroll st-pad">
        <div className="st-search">
          <Search size={18} />
          <input
            placeholder="想弄懂什么？比如：分数"
            aria-label="知识点"
            maxLength={40}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && ask(topic)}
          />
          <Button onClick={() => ask(topic)} disabled={!topic.trim()} loading={!!busy && busy === topic}>
            讲讲
          </Button>
        </div>

        {busy && (
          <div className="r-card st-explain st-rise">
            <h3>
              <Lightbulb size={18} />
              {busy}
            </h3>
            <p className="st-dots" role="status" aria-label="正在想怎么讲">
              <i />
              <i />
              <i />
            </p>
          </div>
        )}
        {shown && (
          <div className="r-card st-explain st-rise">
            <h3>
              <Lightbulb size={18} />
              {shown.topic}
            </h3>
            <p>{shown.content}</p>
          </div>
        )}

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !page ? (
          <ExplainSkeleton />
        ) : (
          <>
            {page.mine.length > 0 && (
              <>
                <h3 className="r-sec-title">错题本里的</h3>
                <div className="st-chips">
                  {page.mine.map((t) => (
                    <button type="button" key={t} className="st-chip-btn warm" onClick={() => ask(t)}>
                      {t}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h3 className="r-sec-title">
              <Sparkles size={15} /> 这个年级常学的
            </h3>
            <div className="st-chips">
              {page.suggest.map((t) => (
                <button type="button" key={t} className="st-chip-btn" onClick={() => ask(t)}>
                  {t}
                </button>
              ))}
            </div>
            {page.history.length > 0 && (
              <>
                <h3 className="r-sec-title">讲过的</h3>
                {page.history.map((h) => (
                  <button type="button" key={h.id} className="r-card st-history" onClick={() => setShown(h)}>
                    <strong>{h.topic}</strong>
                    <small>{h.content}</small>
                  </button>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 知识点页的骨架：错题本里的（浅橙胶囊）、这个年级常学的（白胶囊，标题照常）、讲过的两张卡（知识点 + 一行讲解） */
function ExplainSkeleton() {
  return (
    <Skeleton>
      <Sk w={96} h={19} r={6} className="st-sk-title" />
      <div className="st-chips st-sk-chips">
        {[102, 132, 132, 88, 72, 88, 102].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
          <Sk key={i} w={w} className="st-sk-warm" />
        ))}
      </div>
      <h3 className="r-sec-title">
        <Sparkles size={15} /> 这个年级常学的
      </h3>
      <div className="st-chips st-sk-chips">
        {[102, 132, 133, 72].map((w) => (
          <Sk key={w} w={w} className="st-sk-card" />
        ))}
      </div>
      <Sk w={64} h={19} r={6} className="st-sk-title" />
      {['30%', '46%'].map((w) => (
        <div key={w} className="r-card st-history st-sk-col" style={{ gap: 14 }}>
          <Sk w={w} h={17} />
          <Sk w="92%" h={15} />
        </div>
      ))}
    </Skeleton>
  );
}
