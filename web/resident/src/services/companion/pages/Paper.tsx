import { Pause, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { getPaper } from '../api';
import { speak, stopSpeaking } from '../voice';

/** 读报：今天的社区通知和生活常识，AI 写成一段话，大字显示、点一下念给您听。 */
export default function Paper() {
  const [data, reload, error] = useLoad(getPaper);
  const [playing, setPlaying] = useState(false);
  useEffect(() => stopSpeaking, []);

  const toggle = () => {
    if (!data) return;
    if (playing) {
      stopSpeaking();
      setPlaying(false);
      return;
    }
    if (speak(data.text, () => setPlaying(false))) setPlaying(true);
  };

  return (
    <div className="r-page cp-page">
      <NavBar title="读报" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <>
            <p className="cp-wait">正在给您准备今天的报，稍等几秒…</p>
            <PaperSkeleton />
          </>
        ) : (
          <>
            <div className="cp-paper-head">
              <span>{data.day.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日')}</span>
              <em>{data.label}</em>
            </div>
            <div className="cp-play">
              <Button block onClick={toggle}>
                {playing ? <Pause size={22} /> : <Play size={22} />}
                {playing ? '停下来' : '念给我听'}
              </Button>
            </div>
            <article className="cp-paper">
              {data.text.split(/\n+/).map((p) => (
                <p key={p}>{p}</p>
              ))}
            </article>
            <p className="cp-foot">内容由 AI 根据社区通知整理，生活常识仅供参考；不包含时事新闻。</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 读报骨架：日期 + 标签一行、「念给我听」大按钮、白底报纸卡（三段大字正文） */
function PaperSkeleton() {
  return (
    <Skeleton now>
      <div className="cp-paper-head">
        <Sk w={128} h={17} />
        <Sk w={56} h={18} r={6} />
      </div>
      <div className="cp-play">
        <Sk w="100%" h={60} r={12} />
      </div>
      <article className="cp-paper">
        <SkText widths={['100%', '96%', '100%', '62%']} size={22} gap={18} />
        <SkText widths={['98%', '100%', '44%']} size={22} gap={18} style={{ marginTop: 30 }} />
        <SkText widths={['100%', '92%', '70%']} size={22} gap={18} style={{ marginTop: 30 }} />
      </article>
    </Skeleton>
  );
}
