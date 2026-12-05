import { ArrowLeftRight, Camera, History, Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ErrorState,
  IosSelectSheet,
  NavBar,
  Sk,
  Skeleton,
  shrinkPhoto,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, getMeta, getUsage, type Meta, type Mode, ocr, polish, translate, write } from '../api';
import { rise } from '../parts';

const MODES: Mode[] = ['write', 'translate', 'polish'];
const HINTS: Record<string, string> = {
  leave: '比如：孩子发烧 38.5 度，明天请一天假，作业让同学带回来',
  thanks: '比如：感谢物业王师傅半夜来修水管，很及时',
  notice: '比如：本周六上午九点小区广场跳蚤市场，欢迎参加',
  moments: '比如：周末带爸妈去东湖看樱花，天气很好',
  speech: '比如：社区重阳节活动上代表居民讲几句，感谢志愿者',
  apology: '比如：装修噪音影响了楼下邻居，向他们道歉',
  application: '比如：申请小区活动室周三晚上用来排练合唱',
  greeting: '比如：给老师的教师节祝福，孩子上三年级',
};

/** 首页：写作 / 翻译 / 润色校对三种模式，填好交给 AI，结果在下一页看、复制。 */
export default function Home({ title = '写作翻译' }: { title?: string }) {
  const [params, setParams] = useSearchParams();
  const mode = (MODES.includes(params.get('m') as Mode) ? params.get('m') : 'write') as Mode;
  const [meta, reload, error] = useLoad(getMeta);
  const [usage] = useLoad(getUsage);

  return (
    <div className="r-page wr-page">
      <NavBar
        title={title}
        right={
          <Link to={`${BASE}/history`} className="wr-icon" aria-label="历史记录">
            <History size={22} strokeWidth={1.8} />
          </Link>
        }
      />
      <div className="r-scroll wr-scroll">
        <div className="wr-seg wr-in" role="tablist" style={rise(0)}>
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setParams({ m }, { replace: true })}
            >
              {meta ? meta.modes[m] : <Sk w={m === 'polish' ? 60 : 30} h={15} style={{ margin: '0 auto' }} />}
            </button>
          ))}
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !meta ? (
          <FormSkeleton mode={mode} />
        ) : mode === 'write' ? (
          <WriteForm meta={meta} />
        ) : mode === 'translate' ? (
          <TranslateForm meta={meta} />
        ) : (
          <PolishForm meta={meta} />
        )}
        {usage && (
          <p className="wr-note">
            本月用了 {usage.month_calls} 次，约 {usage.month_tokens.toLocaleString()} Token。现在免费使用，只记录用量。
          </p>
        )}
      </div>
    </div>
  );
}

/** 提交、跳结果页的共同部分 */
function useRun() {
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const run = async (fn: () => Promise<{ id: number }>) => {
    setBusy(true);
    try {
      const r = await fn();
      navigate(`${BASE}/r/${r.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return [busy, run] as const;
}

function Chips({
  options,
  value,
  onPick,
}: {
  options: Record<string, string>;
  value: string;
  onPick: (k: string) => void;
}) {
  return (
    <div className="wr-chips">
      {Object.entries(options).map(([k, name]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onPick(k)}>
          {name}
        </button>
      ))}
    </div>
  );
}

function WriteForm({ meta }: { meta: Meta }) {
  const [scene, setScene] = useState('leave');
  const [tone, setTone] = useState('formal');
  const [length, setLength] = useState('medium');
  const [to, setTo] = useState('');
  const [points, setPoints] = useState('');
  const [busy, run] = useRun();
  return (
    <>
      <div className="wr-form wr-in" style={rise(1)}>
        <div className="wr-field">
          <span>写什么</span>
          <Chips options={meta.scenes} value={scene} onPick={setScene} />
        </div>
        <label className="wr-field">
          <span>写给谁（可不填）</span>
          <input
            value={to}
            maxLength={40}
            onChange={(e) => setTo(e.target.value)}
            placeholder="比如：李老师、王经理、各位邻居"
          />
        </label>
        <label className="wr-field">
          <span>要点</span>
          <textarea
            value={points}
            maxLength={meta.points_max}
            onChange={(e) => setPoints(e.target.value)}
            placeholder={HINTS[scene] ?? '写几句要点'}
          />
          <small className="wr-count">
            {points.length}/{meta.points_max}
          </small>
        </label>
        <div className="wr-field">
          <span>语气</span>
          <Chips options={meta.tones} value={tone} onPick={setTone} />
        </div>
        <div className="wr-field">
          <span>篇幅</span>
          <Chips options={meta.lengths} value={length} onPick={setLength} />
        </div>
      </div>
      <div className="wr-bar">
        <Button
          onClick={() => run(() => write({ scene, tone, length, to, points }))}
          loading={busy}
          disabled={!points.trim()}
        >
          <Sparkles size={18} />
          {busy ? 'AI 正在写…' : '帮我写'}
        </Button>
      </div>
    </>
  );
}

/** 拍照取字：照片在手机上先缩小，识别完只把文字放进输入框，让居民核对。 */
function usePhotoText(onText: (text: string) => void) {
  const file = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const toast = useToast();
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setReading(true);
    try {
      const photo = await shrinkPhoto(f);
      URL.revokeObjectURL(photo.url);
      onText((await ocr(photo.blob)).text);
      toast('认出来了，核对一下');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setReading(false);
      if (file.current) file.current.value = '';
    }
  };
  const input = <input ref={file} type="file" accept="image/*" hidden onChange={(e) => pick(e.target.files?.[0])} />;
  return { input, reading, open: () => file.current?.click() };
}

function TranslateForm({ meta }: { meta: Meta }) {
  const [source, setSource] = useState('auto');
  const [target, setTarget] = useState('en');
  const [text, setText] = useState('');
  const [fromPhoto, setFromPhoto] = useState(false);
  const [busy, run] = useRun();
  const photo = usePhotoText((t) => {
    setText(t);
    setFromPhoto(true);
  });
  const swap = () => {
    if (source === 'auto') return;
    setSource(target);
    setTarget(source);
  };
  return (
    <>
      <div className="wr-form wr-in" style={rise(1)}>
        <div className="wr-langs">
          <IosSelectSheet
            title="选择原文语言"
            ariaLabel="原文语言"
            value={source}
            options={[
              { value: 'auto', label: '自动识别' },
              ...Object.entries(meta.languages).map(([k, n]) => ({ value: k, label: n })),
            ]}
            onChange={setSource}
          />
          <button type="button" onClick={swap} aria-label="对调" disabled={source === 'auto'}>
            <ArrowLeftRight size={18} />
          </button>
          <IosSelectSheet
            title="选择目标语言"
            ariaLabel="译成"
            value={target}
            options={Object.entries(meta.languages).map(([k, n]) => ({ value: k, label: n }))}
            onChange={setTarget}
          />
        </div>
        <label className="wr-field">
          <textarea
            className="tall"
            value={text}
            maxLength={meta.text_max}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setFromPhoto(false);
            }}
            placeholder="输入要翻译的文字，或者拍一张照片：药品说明、菜单、路牌、孩子的英语作业……"
            aria-label="原文"
          />
          <small className="wr-count">
            {text.length}/{meta.text_max}
          </small>
        </label>
        <button type="button" className="wr-photo" onClick={photo.open} disabled={photo.reading}>
          <Camera size={18} />
          {photo.reading ? '正在识别照片里的字…' : '拍照翻译'}
        </button>
        {photo.input}
      </div>
      <div className="wr-bar">
        <Button
          onClick={() => run(() => translate({ text, source, target, from_photo: fromPhoto }))}
          loading={busy}
          disabled={!text.trim() || source === target}
        >
          <Sparkles size={18} />
          {busy ? '正在翻译…' : `翻译成${meta.languages[target]}`}
        </Button>
      </div>
    </>
  );
}

function PolishForm({ meta }: { meta: Meta }) {
  const [text, setText] = useState('');
  const [fromPhoto, setFromPhoto] = useState(false);
  const [busy, run] = useRun();
  const photo = usePhotoText((t) => {
    setText(t);
    setFromPhoto(true);
  });
  return (
    <>
      <div className="wr-form wr-in" style={rise(1)}>
        <label className="wr-field">
          <textarea
            className="tall"
            value={text}
            maxLength={meta.text_max}
            onChange={(e) => setText(e.target.value)}
            placeholder="贴一段要发的文字：通知、发言稿、给老师的消息……AI 改错别字、标点、不通顺的地方，并标出改了哪里。"
            aria-label="原文"
          />
          <small className="wr-count">
            {text.length}/{meta.text_max}
          </small>
        </label>
        <button type="button" className="wr-photo" onClick={photo.open} disabled={photo.reading}>
          <Camera size={18} />
          {photo.reading ? '正在识别照片里的字…' : '拍纸上的字'}
        </button>
        {photo.input}
      </div>
      <div className="wr-bar">
        <Button
          onClick={() => run(() => polish({ text, from_photo: fromPhoto }))}
          loading={busy}
          disabled={!text.trim()}
        >
          <Sparkles size={18} />
          {busy ? '正在润色…' : '润色校对'}
        </Button>
      </div>
    </>
  );
}

/** 表单还没回来（场景、语气、语言这些选项从接口来）：按当前模式画。字段名照常，选项胶囊、输入框换灰块，底部按钮不能点 */
function FormSkeleton({ mode }: { mode: Mode }) {
  // on：默认选中的那个（紫色），和加载完的默认选项同位置
  const chips = (ws: number[], on: number) => (
    <div className="wr-chips">
      {ws.map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
        <Sk key={i} w={w} h={38} r={19} className={i === on ? 'wr-sk-tint' : undefined} />
      ))}
    </div>
  );
  const photo = <Sk w={mode === 'translate' ? 118 : 128} h={40} r={20} className="wr-sk-tint" />;
  return (
    <>
      <Skeleton className="wr-form">
        {mode === 'write' && (
          <>
            <div className="wr-field">
              <span>写什么</span>
              {chips([74, 74, 60, 104, 74, 74, 74, 74], 0)}
            </div>
            <div className="wr-field">
              <span>写给谁（可不填）</span>
              <Sk w="100%" h={48} r={14} />
            </div>
            <div className="wr-field">
              <span>要点</span>
              <Sk w="100%" h={120} r={14} />
              <Sk w={40} h={13} style={{ alignSelf: 'flex-end' }} />
            </div>
            <div className="wr-field">
              <span>语气</span>
              {chips([60, 60, 60], 0)}
            </div>
            <div className="wr-field">
              <span>篇幅</span>
              {chips([98, 102, 98], 1)}
            </div>
          </>
        )}
        {mode === 'translate' && (
          <>
            <div className="wr-langs">
              <Sk w="100%" h={46} r={14} />
              <Sk w={44} h={44} className="wr-sk-tint" />
              <Sk w="100%" h={46} r={14} />
            </div>
            <Sk w="100%" h={200} r={14} />
            <Sk w={50} h={13} style={{ alignSelf: 'flex-end', marginTop: -10 }} />
            {photo}
          </>
        )}
        {mode === 'polish' && (
          <>
            <Sk w="100%" h={200} r={14} />
            <Sk w={50} h={13} style={{ alignSelf: 'flex-end', marginTop: -10 }} />
            {photo}
          </>
        )}
      </Skeleton>
      <div className="wr-bar">
        <Button disabled>
          <Sparkles size={18} />
          {mode === 'write' ? '帮我写' : mode === 'translate' ? '翻译' : '润色校对'}
        </Button>
      </div>
    </>
  );
}
