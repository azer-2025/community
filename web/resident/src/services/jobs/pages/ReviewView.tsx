import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { adoptReview, copyText, getReview } from '../api';
import { rise, ScoreRing } from '../parts';

const FOOTER = '（内容由 AI 生成）';

/** 一次简历优化的结果：打分、总评、几条建议、改写版本；「用这一版」替换现在的简历。 */
export default function ReviewView() {
  const id = Number(useParams().id);
  const [rv, reload, error] = useLoad(() => getReview(id), [id]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const adopt = async () => {
    setBusy(true);
    try {
      await adoptReview(id);
      toast('已换成这一版，在「我的简历」里还能改');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await copyText(`${rv?.rewritten ?? ''}\n${FOOTER}`);
      toast('复制好了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page jb-page">
      <NavBar title="简历优化" />
      <div className="r-scroll jb-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rv ? (
          <ReviewSkeleton />
        ) : (
          <>
            <div className="jb-score-card jb-in" style={rise(0)}>
              <ScoreRing score={rv.score} max={10} />
              <div>
                <small>{rv.target ? `按「${rv.target}」看` : '现在这份简历'}</small>
                <b>{rv.summary}</b>
                <span className="jb-ai">{rv.label}</span>
              </div>
            </div>
            <div className="jb-sec">
              <h3>
                修改建议<em>{rv.suggestions?.length ?? 0}</em>
              </h3>
            </div>
            <ol className="jb-tips">
              {rv.suggestions?.map((s, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 建议按顺序列，标题可能重复
                <li key={k} className="jb-in" style={rise(1 + k)}>
                  <b>{s.title}</b>
                  <p>{s.detail}</p>
                </li>
              ))}
            </ol>
            {rv.rewritten && (
              <>
                <div className="jb-sec">
                  <h3>改写版本</h3>
                  <button type="button" onClick={copy}>
                    <Copy size={14} /> 复制
                  </button>
                </div>
                <div className="jb-out">
                  <div className="jb-out-text">{rv.rewritten}</div>
                </div>
                <p className="jb-note">【补充：…】是需要您自己填的内容。AI 只用您写过的经历，发出去前请核对一遍。</p>
              </>
            )}
          </>
        )}
      </div>
      {rv?.rewritten && (
        <div className="jb-bar">
          <Button onClick={adopt} loading={busy} disabled={rv.adopted}>
            {rv.adopted ? (
              <>
                <Check size={18} />
                已用这一版
              </>
            ) : (
              '用这一版替换我的简历'
            )}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 优化结果还没回来：浅绿分数卡（圆环、看的方向、三行总评、AI 标识）、「修改建议」下四条（序号圆点、标题、两行说明） */
function ReviewSkeleton() {
  return (
    <Skeleton>
      <div className="jb-score-card">
        <Sk w={76} h={76} r="50%" className="jb-sk-ring" />
        <div className="jb-sk-col" style={{ flex: 1 }}>
          <Sk w={100} h={13} />
          <SkText widths={['96%', '96%', '40%']} size={17} gap={10} style={{ width: '100%', margin: '4px 0' }} />
          <Sk w={60} h={22} className="jb-sk-white" />
        </div>
      </div>
      <div className="jb-sec">
        <h3>修改建议</h3>
      </div>
      <ol className="jb-tips jb-sk-tips">
        {['46%', '34%', '34%', '40%'].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的四条建议
          <li key={i}>
            <Sk w={w} h={17} style={{ margin: '3px 0 8px' }} />
            <SkText widths={['94%', '56%']} size={15} gap={9} />
          </li>
        ))}
      </ol>
    </Skeleton>
  );
}
