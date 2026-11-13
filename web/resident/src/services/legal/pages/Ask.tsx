import { ArrowUp, BookOpen, Footprints, Phone, Trash2, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { ask, BASE, deleteCase, getCase, getMeta, type Turn } from '../api';

const EXAMPLES: Record<string, string[]> = {
  rent: ['房东不退押金怎么办？', '没到期房东要收房，能要赔偿吗？'],
  labor: ['公司拖欠工资两个月了', '被辞退了没有补偿'],
  contract: ['对方收了定金不发货', '合同里的违约金太高了能改吗？'],
  debt: ['朋友借钱不还，只有微信转账记录', '借条上没写利息能要利息吗？'],
  neighbor: ['楼上漏水把我家泡了', '邻居在楼道堆东西'],
  family: ['离婚时房子怎么分？', '父母的房子子女怎么继承？'],
  consumer: ['买到假货商家不认', '健身卡老板跑路了'],
};

/** 问答：选好的场景下一问一答；每条意见带依据和下一步，注明仅供参考；说到人身安全先提示 110。 */
export default function Ask() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const caseParam = Number(params.get('case')) || null;
  const [data, reload, error] = useLoad(
    () => Promise.all([getMeta(), caseParam ? getCase(caseParam) : Promise.resolve(null)]),
    [caseParam],
  );
  const [turns, setTurns] = useState<Turn[]>([]);
  const [caseId, setCaseId] = useState<number | null>(caseParam);
  const [scene, setScene] = useState(params.get('scene') ?? '');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const c = data?.[1];
    if (c) {
      setTurns(c.turns ?? []);
      setCaseId(c.id);
      setScene(c.scene);
    }
  }, [data]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新消息就滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, sending]);

  const send = async (raw: string) => {
    const said = raw.trim();
    if (!said || sending) return;
    setSending(true);
    setText('');
    setTurns((t) => [...t, { id: -1, role: 'user', text: said } as Turn]);
    try {
      const c = await ask(said, scene, caseId);
      setTurns(c.turns ?? []);
      setCaseId(c.id);
    } catch (e) {
      setTurns((t) => t.filter((x) => x.id !== -1));
      setText(said);
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (!caseId) return;
    try {
      await deleteCase(caseId);
      toast('这次咨询删掉了');
      navigate(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  if (error)
    return (
      <div className="r-page lg-page">
        <NavBar title="法律咨询" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="r-page lg-page">
        <NavBar title="法律咨询" />
        <AskSkeleton withCase={!!caseParam} scene={!!scene} />
      </div>
    );
  const meta = data[0];
  const sceneName = meta.scenes.find((s) => s.key === scene)?.name;

  return (
    <div className="r-page lg-page">
      <NavBar
        title={sceneName ? `${sceneName}问题` : '法律咨询'}
        right={
          caseId && (
            <button type="button" className="lg-nav-btn" onClick={() => void remove()} aria-label="删除这次咨询">
              <Trash2 size={18} />
            </button>
          )
        }
      />
      <div className="r-scroll lg-chat">
        {!caseId && (
          <div className="lg-pick">
            <p>什么方面的事？</p>
            <div className="lg-chips">
              {meta.scenes.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={scene === s.key ? 'on' : ''}
                  onClick={() => setScene(s.key)}
                >
                  {s.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.length === 0 && scene && (
          <div className="lg-bubble ai">
            把遇到的事说清楚：什么时候、和谁、什么事、现在手里有什么证据（合同、聊天记录、转账记录）。说得越具体，意见越准。
            {EXAMPLES[scene] && (
              <div className="lg-examples">
                {EXAMPLES[scene].map((q) => (
                  <button key={q} type="button" onClick={() => void send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {turns.map((t, i) =>
          t.role === 'user' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: 对话只往后加
            <div key={`${t.id}-${i}`} className="lg-bubble me">
              {t.text}
            </div>
          ) : (
            <Opinion key={t.id} t={t} />
          ),
        )}
        {sending && (
          <div className="lg-bubble ai lg-typing" role="status" aria-label="正在分析">
            正在查法律、想办法，十几秒…
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="lg-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <textarea
          rows={1}
          value={text}
          maxLength={meta.question_max}
          disabled={!scene}
          placeholder={scene ? '说说遇到的事' : '先选上面的场景'}
          onChange={(e) => setText(e.target.value)}
          aria-label="输入问题"
        />
        <button type="submit" disabled={!text.trim() || sending || !scene} aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </form>
    </div>
  );
}

/**
 * 还没读出来：接着以前的咨询时，画一问（右边蓝气泡）一答（左边白气泡：意见几行、依据、下一步）；
 * 新开的咨询画「什么方面的事？」和一排场景胶囊。底下输入框照常显示。
 */
function AskSkeleton({ withCase, scene }: { withCase: boolean; scene: boolean }) {
  return (
    <>
      <Skeleton className="r-scroll lg-chat">
        {withCase ? (
          <>
            <div className="lg-bubble me lg-sk-me">
              <SkText widths={['100%', '46%']} size={16} gap={11} style={{ padding: '4px 0' }} />
            </div>
            <div className="lg-bubble ai" style={{ width: '92%' }}>
              <SkText widths={['96%', '90%', '94%', '40%']} size={16} gap={11} style={{ padding: '4px 0' }} />
              <Sk w={60} h={15} r={5} style={{ marginTop: 18 }} />
              <SkText widths={['86%', '70%']} size={15} gap={10} style={{ marginTop: 12 }} />
              <Sk w={100} h={15} r={5} style={{ marginTop: 18 }} />
              <SkText widths={['92%', '80%', '64%']} size={15} gap={10} style={{ marginTop: 12 }} />
            </div>
          </>
        ) : (
          <div className="lg-pick">
            <p>什么方面的事？</p>
            <div className="lg-chips">
              {[62, 62, 62, 62, 62, 92, 92].map((w, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
                <Sk key={k} w={w} h={36} r={18} />
              ))}
            </div>
          </div>
        )}
      </Skeleton>
      <div className="lg-input">
        <textarea
          rows={1}
          disabled
          placeholder={withCase || scene ? '说说遇到的事' : '先选上面的场景'}
          aria-label="输入问题"
        />
        <button type="button" disabled aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </div>
    </>
  );
}

function Opinion({ t }: { t: Turn }) {
  return (
    <div className="lg-bubble ai">
      {t.urgent && t.urgent_phone && (
        <a className="lg-urgent" href={`tel:${t.urgent_phone}`}>
          <Phone size={18} /> 人身安全受到威胁，请立即拨打 {t.urgent_phone}
        </a>
      )}
      <p>{t.text}</p>
      {t.laws.length > 0 && (
        <div className="lg-block">
          <h4>
            <BookOpen size={16} /> 依据
          </h4>
          <ul>
            {t.laws.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      {t.steps.length > 0 && (
        <div className="lg-block">
          <h4>
            <Footprints size={16} /> 下一步怎么做
          </h4>
          <ol>
            {t.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}
      <div className="lg-ref">
        <em>{t.label}</em>
        {t.disclaimer}
      </div>
      <Link to={`${BASE}/lawyer`} className="lg-to-lawyer">
        <UserRound size={16} /> 转人工律师
      </Link>
    </div>
  );
}
