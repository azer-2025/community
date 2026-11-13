import { Lightbulb, Mic, Send, Square, ThumbsUp, TrendingUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { answerInterview, BASE, getInterview, type Interview, voiceAnswer } from '../api';
import { rise, ScoreRing } from '../parts';
import { useRecorder } from '../recorder';

/** 一场模拟面试：面试官一题一题问，居民打字或说话回答，每题给分和点评，答完给总评。 */
export default function Session() {
  const id = Number(useParams().id);
  const [loaded, reload, error] = useLoad(() => getInterview(id), [id]);
  const [iv, setIv] = useState<Interview>();
  const [text, setText] = useState('');
  const [voice, setVoice] = useState(false);
  const [busy, setBusy] = useState('');
  const toast = useToast();
  const mic = useRecorder(120);
  const end = useRef<HTMLDivElement>(null);
  const follow = useRef(false); // 答过题后跟着滚到底；打开已经练完的那场停在开头

  useEffect(() => setIv(loaded), [loaded]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 答完一题、出现新题时滚到底
  useEffect(() => {
    if (follow.current || (iv && !iv.finished)) end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [iv?.answered, busy]);

  const send = async () => {
    if (!iv || !text.trim()) return;
    setBusy('send');
    follow.current = true;
    try {
      setIv(await answerInterview(iv.id, text.trim(), voice));
      setText('');
      setVoice(false);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const talk = async () => {
    if (mic.recording) return mic.stop();
    try {
      const got = await mic.start();
      if (!got || !iv) return;
      setBusy('asr');
      const r = await voiceAnswer(iv.id, got.blob, got.filename);
      setText((t) => (t.trim() ? `${t.trim()}${r.text}` : r.text));
      setVoice(true);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const turns = iv?.turns ?? [];
  return (
    <div className="r-page jb-page">
      <NavBar title={iv ? iv.title : '模拟面试'} />
      <div className="r-scroll jb-scroll jb-chat">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !iv ? (
          <SessionSkeleton />
        ) : (
          <>
            <p className="jb-progress">
              {iv.finished ? `${iv.total} 道题都答完了` : `第 ${Math.min(iv.answered + 1, iv.total)} / ${iv.total} 题`}
              <span className="jb-ai">点评由 {iv.label}</span>
            </p>
            {turns.map((t, k) => (
              <div key={t.question} className="jb-turn">
                <div className="jb-bubble q jb-in" style={rise(0)}>
                  <small>面试官 · 第 {k + 1} 题</small>
                  {t.question}
                </div>
                {t.answer && (
                  <>
                    <div className="jb-bubble a jb-in" style={rise(1)}>
                      {t.voice && (
                        <small>
                          <Mic size={12} /> 语音转的文字
                        </small>
                      )}
                      {t.answer}
                    </div>
                    <div className="jb-comment jb-in" style={rise(2)}>
                      <span className="jb-score">
                        {t.score} / {iv.score_max}
                      </span>
                      <p>{t.comment}</p>
                      {t.better && (
                        <p className="jb-better">
                          <Lightbulb size={14} /> {t.better}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            ))}
            {busy === 'send' && (
              <div className="jb-bubble q typing">
                <i />
                <i />
                <i />
              </div>
            )}
            {iv.finished && (
              <div className="jb-summary jb-in" style={rise(1)}>
                <div className="jb-score-card">
                  <ScoreRing score={iv.score ?? 0} max={iv.score_max} />
                  <div>
                    <small>总评</small>
                    <b>{iv.summary?.comment}</b>
                  </div>
                </div>
                {!!iv.summary?.strengths?.length && (
                  <div className="jb-sum-list good">
                    <h4>
                      <ThumbsUp size={15} /> 做得好的
                    </h4>
                    <ul>
                      {iv.summary.strengths.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!iv.summary?.improve?.length && (
                  <div className="jb-sum-list">
                    <h4>
                      <TrendingUp size={15} /> 下次注意
                    </h4>
                    <ul>
                      {iv.summary.improve.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="jb-hero-row">
                  <Link to={`${BASE}/interview`} className="r-btn ghost">
                    再练一场
                  </Link>
                  {iv.job_id && (
                    <Link to={`${BASE}/j/${iv.job_id}`} className="r-btn jb-solid">
                      去看这个岗位
                    </Link>
                  )}
                </div>
                <p className="jb-note">这只是练习，点评由 AI 生成，仅供参考。</p>
              </div>
            )}
            <div ref={end} />
          </>
        )}
      </div>
      {iv && !iv.finished && (
        <div className="jb-bar jb-answer">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setVoice(false);
            }}
            placeholder={mic.recording ? `正在听…${mic.seconds} 秒，再点一下结束` : '打字回答，或者点话筒说'}
            maxLength={1000}
            rows={2}
            aria-label="回答"
            disabled={busy === 'send'}
          />
          {mic.supported && (
            <button
              type="button"
              className={`jb-mic${mic.recording ? ' on' : ''}`}
              onClick={talk}
              disabled={busy === 'asr' || busy === 'send'}
              aria-label={mic.recording ? '说完了' : '说话回答'}
            >
              {busy === 'asr' ? (
                <span className="r-spinner" />
              ) : mic.recording ? (
                <Square size={18} />
              ) : (
                <Mic size={20} />
              )}
            </button>
          )}
          <Button
            onClick={send}
            loading={busy === 'send'}
            disabled={!text.trim() || mic.recording}
            aria-label="提交回答"
          >
            <Send size={18} />
          </Button>
        </div>
      )}
    </div>
  );
}

/** 面试记录还没回来：进度一行和 AI 标识、面试官的题（左边浅灰气泡）、自己的回答（右边绿气泡）、虚线点评卡，再一道题 */
function SessionSkeleton() {
  return (
    <Skeleton>
      <div className="jb-progress">
        <Sk w={90} h={13} />
        <Sk w={104} h={22} className="jb-sk-chip" />
      </div>
      <div className="jb-turn">
        <div className="jb-sk-q" style={{ width: '64%' }}>
          <Sk w={84} h={12} />
          <Sk w="92%" h={17} />
        </div>
        <Sk w="78%" h={128} r="18px 6px 18px 18px" className="jb-sk-t jb-sk-a" />
        <div className="jb-comment">
          <Sk w={50} h={15} className="jb-sk-t" style={{ margin: '3px 0 8px' }} />
          <SkText widths={['92%', '60%', '96%', '48%']} size={15} gap={9} />
        </div>
      </div>
      <div className="jb-turn">
        <div className="jb-sk-q" style={{ width: '74%' }}>
          <Sk w={84} h={12} />
          <SkText widths={['94%', '70%']} size={17} gap={10} />
        </div>
      </div>
    </Skeleton>
  );
}
