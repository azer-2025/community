import { BookOpen, ChevronRight, History, Lightbulb, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ApplePromptComposer, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { explain, explainPage, type Explain as Item } from '../api';
import { isLocked, useClock } from '../clock';

/** 知识点讲解（纯白苹果风：统一磨砂顶栏 + 提问卡 + 分组胶囊卡 + 分组历史列表） */
export default function Explain() {
  const toast = useToast();
  const { refresh } = useClock();
  const [params] = useSearchParams();
  const [page, reload, error] = useLoad(explainPage);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState('');
  const [shown, setShown] = useState<Item | null>(null);
  const asked = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const ask = async (t: string) => {
    if (!t.trim() || busy) return;
    setBusy(t);
    setShown(null);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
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
      void ask(t);
    }
  }, []);

  const openHistory = (h: Item) => {
    setShown(h);
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="r-page bl-page st-ex-page">
      <BillsHeader title="讲讲知识点" />

      <div ref={scrollRef} className="r-scroll st-ex-scroll">
        {/* 顶部提问卡 */}
        <section className="st-ex-hero" aria-label="输入知识点">
          <div className="st-ex-hero-head">
            <span className="st-ex-badge" aria-hidden="true">
              <Lightbulb size={18} strokeWidth={2.1} />
            </span>
            <div>
              <h2>想弄懂哪个知识点？</h2>
              <p>输入关键词或点下方标签，按年级一步步讲明白</p>
            </div>
          </div>
          <ApplePromptComposer
            value={topic}
            onChange={setTopic}
            onSubmit={() => void ask(topic)}
            maxLength={40}
            loading={!!busy && busy === topic}
            disabled={!!busy}
            placeholder="想弄懂什么？比如：分数、周长、一般现在时…"
            ariaLabel="知识点"
            submitLabel="讲讲"
          />
        </section>

        {/* 讲解中 / 讲解结果卡 */}
        {busy && (
          <section className="st-ex-result st-ex-rise" aria-live="polite">
            <div className="st-ex-res-head">
              <span className="st-ex-res-ic" aria-hidden="true">
                <Lightbulb size={16} strokeWidth={2.2} />
              </span>
              <h3>{busy}</h3>
            </div>
            <p className="st-dots" role="status" aria-label="正在想怎么讲">
              <i />
              <i />
              <i />
            </p>
          </section>
        )}

        {shown && (
          <section className="st-ex-result st-ex-rise">
            <div className="st-ex-res-head">
              <span className="st-ex-res-ic" aria-hidden="true">
                <Lightbulb size={16} strokeWidth={2.2} />
              </span>
              <h3>{shown.topic}</h3>
            </div>
            <p className="st-ex-res-body">{shown.content}</p>
          </section>
        )}

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !page ? (
          <ExplainSkeleton />
        ) : (
          <>
            {page.mine.length > 0 && (
              <section className="st-ex-card" aria-label="错题本里的知识点">
                <div className="st-ex-sec-head">
                  <span className="st-ex-sec-ic is-warm" aria-hidden="true">
                    <BookOpen size={14} strokeWidth={2.2} />
                  </span>
                  <h3>错题本里的</h3>
                  <small>{page.mine.length} 个</small>
                </div>
                <div className="st-ex-pills">
                  {page.mine.map((t) => (
                    <button
                      type="button"
                      key={t}
                      className={`st-ex-pill is-warm${shown?.topic === t ? ' is-on' : ''}`}
                      onClick={() => void ask(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="st-ex-card" aria-label="这个年级常学的知识点">
              <div className="st-ex-sec-head">
                <span className="st-ex-sec-ic is-blue" aria-hidden="true">
                  <Sparkles size={14} strokeWidth={2.2} />
                </span>
                <h3>这个年级常学的</h3>
                <small>{page.suggest.length} 个</small>
              </div>
              <div className="st-ex-pills">
                {page.suggest.map((t) => (
                  <button
                    type="button"
                    key={t}
                    className={`st-ex-pill${shown?.topic === t ? ' is-on' : ''}`}
                    onClick={() => void ask(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </section>

            {page.history.length > 0 && (
              <section className="st-ex-card is-list" aria-label="讲过的知识点">
                <div className="st-ex-sec-head">
                  <span className="st-ex-sec-ic is-neutral" aria-hidden="true">
                    <History size={14} strokeWidth={2.2} />
                  </span>
                  <h3>讲过的</h3>
                  <small>{page.history.length} 条</small>
                </div>
                <div className="st-ex-hist">
                  {page.history.map((h) => (
                    <button type="button" key={h.id} className="st-ex-hist-row" onClick={() => openHistory(h)}>
                      <div className="st-ex-hist-tx">
                        <strong>{h.topic}</strong>
                        <small>{h.content}</small>
                      </div>
                      <ChevronRight size={16} strokeWidth={2.1} className="st-ex-chev" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ExplainSkeleton() {
  return (
    <Skeleton>
      <div className="st-ex-card">
        <Sk w={110} h={17} r={6} />
        <div className="st-ex-pills">
          {[104, 126, 98, 118, 92].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
            <Sk key={i} w={w} h={34} r={17} />
          ))}
        </div>
      </div>
      <div className="st-ex-card">
        <Sk w={128} h={17} r={6} />
        <div className="st-ex-pills">
          {[96, 120, 116, 78].map((w, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
            <Sk key={i} w={w} h={34} r={17} />
          ))}
        </div>
      </div>
    </Skeleton>
  );
}
