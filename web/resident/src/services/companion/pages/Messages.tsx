import { Pause, Play, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { getMessages, type Message, markPlayed, timeText } from '../api';
import { speak, stopSpeaking } from '../voice';

/** 子女留言（老人这边）：语音点一下就放，文字也能念出来；放过的记「听过了」。 */
export default function Messages() {
  const toast = useToast();
  const [data, reload, error] = useLoad(getMessages);
  const [list, setList] = useState<Message[]>([]);
  const [playing, setPlaying] = useState<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (data) setList(data);
  }, [data]);
  useEffect(
    () => () => {
      audio.current?.pause();
      stopSpeaking();
    },
    [],
  );

  const done = (m: Message) => {
    if (m.played) return;
    markPlayed(m.id).then(
      (x) => setList((l) => l.map((y) => (y.id === x.id ? { ...y, played: true } : y))),
      () => {},
    );
  };

  const play = (m: Message) => {
    audio.current?.pause();
    stopSpeaking();
    if (playing === m.id) {
      setPlaying(null);
      return;
    }
    setPlaying(m.id);
    if (m.voice && m.audio_url) {
      const a = new Audio(m.audio_url);
      audio.current = a;
      a.onended = () => {
        setPlaying(null);
        if (m.text) speak(m.text);
      };
      a.play().then(
        () => done(m),
        () => {
          setPlaying(null);
          toast('这段语音放不出来，请稍后再试', 'err');
        },
      );
    } else {
      speak(`${m.from.name}说：${m.text}`, () => setPlaying(null));
      done(m);
    }
  };

  return (
    <div className="r-page cp-page">
      <NavBar title="子女留言" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <MessagesSkeleton />
        ) : list.length === 0 ? (
          <Empty>
            还没有留言
            <br />
            <small>家里人在「老人陪伴」里给您留了话，会显示在这里</small>
          </Empty>
        ) : (
          <div className="cp-list">
            {list.map((m) => (
              <button key={m.id} type="button" className={`cp-msg${m.played ? '' : ' new'}`} onClick={() => play(m)}>
                <span className="cp-msg-ic">
                  {playing === m.id ? <Pause size={26} /> : m.voice ? <Play size={26} /> : <Volume2 size={26} />}
                </span>
                <span className="cp-msg-body">
                  <b>
                    {m.from.name}
                    {!m.played && <em>新</em>}
                  </b>
                  {m.voice && <small className="cp-sec">语音 {m.seconds} 秒</small>}
                  {m.text && <span>{m.text}</span>}
                  <small>{timeText(m.created_at)}</small>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 子女留言骨架：留言卡 4 张（左圆形播放钮 56 + 名字、语音秒数/文字两行、时间） */
function MessagesSkeleton() {
  return (
    <Skeleton>
      <div className="cp-list">
        {[
          ['28%', '30%'],
          ['22%', ''],
          ['30%', '24%'],
          ['26%', ''],
        ].map(([name, sec], i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
          <div key={i} className="cp-msg">
            <Sk w={56} h={56} r="50%" />
            <span className="cp-msg-body">
              <Sk w={name} h={19} />
              {sec && <Sk w={sec} h={14} />}
              <SkText widths={sec ? ['80%'] : ['94%', '56%']} size={18} gap={12} style={{ margin: '4px 0' }} />
              <Sk w={96} h={13} />
            </span>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
