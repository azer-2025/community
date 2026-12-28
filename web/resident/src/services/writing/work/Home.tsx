import {
  AlignLeft,
  ArrowLeftRight,
  Camera,
  ChevronDown,
  History,
  Languages,
  PenLine,
  Sparkles,
  SpellCheck2,
  SwatchBook,
} from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AppleChipGroup, Button, ErrorState, Sk, Skeleton, shrinkPhoto, useLoad, useToast } from '../../../components';
import { getMeta, getUsage, type Meta, type Mode, ocr, polish, translate, write } from '../api';
import { WORK_BASE as BASE } from './paths';
import { IosSelectSheet } from './WorkControls';
import { NavBar } from './WorkNavBar';

const MODES: Mode[] = ['write', 'translate', 'polish'];
const ICON = { write: PenLine, translate: Languages, polish: SpellCheck2 };
const HINTS: Record<string, string> = {
  leave: '孩子发烧，明天请一天假，想请同学帮忙带回作业。',
  thanks: '物业王师傅半夜赶来修好水管，想向他道谢。',
  notice: '本周六上午九点，欢迎大家到小区广场参加旧书交换会。',
  moments: '周末带爸妈去东湖赏樱，天气很好。',
  speech: '在社区重阳节活动上代表居民发言，感谢志愿者。',
  apology: '装修噪音影响了楼下邻居，想向他们道歉。',
  application: '申请周三晚上借用小区活动室排练合唱。',
  greeting: '给孩子的班主任送上教师节祝福，孩子上三年级。',
};

export default function Home() {
  const [params, setParams] = useSearchParams();
  const mode = (MODES.includes(params.get('m') as Mode) ? params.get('m') : 'write') as Mode;
  const [meta, reload, error] = useLoad(getMeta);
  const [usage] = useLoad(getUsage);
  return (
    <div className="r-page wk-page">
      <NavBar
        title="工作助手"
        right={
          <Link to={`${BASE}/history`} aria-label="历史记录" className="wk-history">
            <History size={17} strokeWidth={1.9} /> 历史
          </Link>
        }
      />
      <div className="r-scroll wk-scroll">
        <AppleChipGroup
          className="wk-seg"
          ariaLabel="工作模式"
          variant="track"
          fullWidth
          value={mode}
          options={MODES.map((m) => {
            const Icon = ICON[m];
            return {
              value: m,
              icon: meta ? <Icon size={17} aria-hidden="true" /> : undefined,
              label: meta ? meta.modes[m] : <Sk w={m === 'polish' ? 58 : 32} h={15} />,
            };
          })}
          onChange={(m) => setParams({ m }, { replace: true })}
        />
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !meta ? (
          <FormSkeleton mode={mode} />
        ) : mode === 'write' ? (
          <WriteForm meta={meta} />
        ) : (
          <TextForm key={mode} mode={mode} meta={meta} />
        )}
        {usage && (
          <details className="wk-usage">
            <summary>
              本月已使用 {usage.month_calls} 次 <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <p>
              约 {usage.month_tokens.toLocaleString()} Token{usage.free ? '，目前免费，仅记录用量。' : '。'}
            </p>
          </details>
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

function Choices({
  title,
  icon,
  options,
  value,
  onPick,
}: {
  title: string;
  icon: ReactNode;
  options: Record<string, string>;
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <div className="wk-setting">
      <span>
        {icon}
        {title}
      </span>
      <AppleChipGroup
        ariaLabel={title}
        variant="track"
        fullWidth
        options={Object.entries(options).map(([key, label]) => ({ value: key, label }))}
        value={value}
        onChange={onPick}
      />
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
    <div className="wk-form wk-in">
      <div className="wk-paper">
        <div className="wk-scene">
          <span>写什么</span>
          <IosSelectSheet
            title="选择写作场景"
            ariaLabel={`写什么：${meta.scenes[scene]}`}
            value={scene}
            options={Object.entries(meta.scenes).map(([value, label]) => ({ value, label }))}
            onChange={setScene}
          />
        </div>
        <label className="wk-to">
          <span>写给谁</span>
          <input value={to} maxLength={40} onChange={(e) => setTo(e.target.value)} placeholder="称呼或姓名（选填）" />
        </label>
        <label className="wk-field">
          <span>要点</span>
          <textarea
            aria-label="要点"
            value={points}
            maxLength={meta.points_max}
            onChange={(e) => setPoints(e.target.value)}
            placeholder={HINTS[scene] ? `比如：${HINTS[scene]}` : '写下你的想法'}
          />
          <small className="wk-count">
            {points.length} / {meta.points_max}
          </small>
        </label>
      </div>
      <div className="wk-settings">
        <Choices
          title="语气"
          icon={<SwatchBook size={17} aria-hidden="true" />}
          options={meta.tones}
          value={tone}
          onPick={setTone}
        />
        <Choices
          title="篇幅"
          icon={<AlignLeft size={17} aria-hidden="true" />}
          options={meta.lengths}
          value={length}
          onPick={setLength}
        />
      </div>
      <Button
        className="wk-submit"
        onClick={() => run(() => write({ scene, tone, length, to, points }))}
        loading={busy}
        disabled={!points.trim()}
      >
        <Sparkles size={18} aria-hidden="true" />
        {busy ? 'AI 正在写…' : '帮我写'}
      </Button>
    </div>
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

function TextForm({ meta, mode }: { meta: Meta; mode: 'translate' | 'polish' }) {
  const [source, setSource] = useState('auto');
  const [target, setTarget] = useState('en');
  const [text, setText] = useState('');
  const [fromPhoto, setFromPhoto] = useState(false);
  const [busy, run] = useRun();
  const translating = mode === 'translate';
  const languages = Object.entries(meta.languages).map(([value, label]) => ({ value, label }));
  const photo = usePhotoText((t) => {
    setText(t);
    setFromPhoto(true);
  });
  const submit = () =>
    run(() =>
      translating
        ? translate({ text, source, target, from_photo: fromPhoto })
        : polish({ text, from_photo: fromPhoto }),
    );
  return (
    <div className="wk-form wk-in">
      <div className="wk-paper">
        {translating && (
          <div className="wk-langs">
            <IosSelectSheet
              title="选择原文语言"
              ariaLabel="原文语言"
              value={source}
              options={[{ value: 'auto', label: '自动识别' }, ...languages]}
              onChange={setSource}
            />
            <button
              type="button"
              className="wk-swap"
              aria-label="对调"
              disabled={source === 'auto'}
              onClick={() => {
                setSource(target);
                setTarget(source);
              }}
            >
              <ArrowLeftRight size={19} />
            </button>
            <IosSelectSheet
              title="选择目标语言"
              ariaLabel="译成"
              value={target}
              options={languages}
              onChange={setTarget}
            />
          </div>
        )}
        <label className="wk-field">
          <span>原文</span>
          <textarea
            className="tall"
            aria-label="原文"
            value={text}
            maxLength={meta.text_max}
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) setFromPhoto(false);
            }}
            placeholder={translating ? '输入要翻译的文字，或拍照识别。' : '粘贴一段文字，检查错别字、标点和表达。'}
          />
        </label>
        <div className="wk-paper-foot">
          <button type="button" className="wk-photo" onClick={photo.open} disabled={photo.reading || busy}>
            <Camera size={19} />
            {photo.reading ? '正在识别…' : translating ? '拍照翻译' : '拍纸上的字'}
          </button>
          {photo.input}
          <small className="wk-count">
            {text.length} / {meta.text_max}
          </small>
        </div>
      </div>
      {translating && source === target && (
        <p className="wk-note" role="status">
          请换一种目标语言。
        </p>
      )}
      <Button
        className="wk-submit"
        onClick={submit}
        loading={busy}
        disabled={!text.trim() || photo.reading || (translating && source === target)}
      >
        <Sparkles size={18} aria-hidden="true" />
        {translating ? (busy ? '正在翻译…' : `翻译成${meta.languages[target]}`) : busy ? '正在润色…' : '润色校对'}
      </Button>
    </div>
  );
}

function FormSkeleton({ mode }: { mode: Mode }) {
  return (
    <Skeleton className="wk-form">
      <div className="wk-paper">
        {mode !== 'polish' && <Sk w="100%" h={50} r={12} />}
        <Sk w="50%" h={18} style={{ margin: '18px 0' }} />
        <Sk w="90%" h={16} />
        <Sk w="68%" h={16} style={{ margin: '12px 0 110px' }} />
      </div>
      {mode === 'write' && (
        <>
          <Sk w="100%" h={44} r={16} />
          <Sk w="100%" h={44} r={16} />
        </>
      )}
      <Sk w="100%" h={52} r={26} />
    </Skeleton>
  );
}
