import { Camera, ImagePlus, ScanText, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Button,
  ErrorState,
  NavBar,
  type Photo,
  Sk,
  Skeleton,
  shrinkPhoto,
  useLoad,
  useToast,
} from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { kidsHome, readPages, submitEssay } from '../api';

/** 交一篇作文：拍几页认字（核对改错）或直接输入 → 选年级、写题目 → 交给老师批改。 */
export default function Write() {
  const [params] = useSearchParams();
  const byPhoto = params.get('by') === 'photo';
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [home, reload, error] = useLoad(kidsHome);
  const [grade, setGrade] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [pages, setPages] = useState<Photo[]>([]);
  const [read, setRead] = useState(!byPhoto);
  const [busy, setBusy] = useState<'' | 'ocr' | 'send'>('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (home && !grade) setGrade(home.grade);
  }, [home, grade]);
  useEffect(
    () => () => {
      for (const p of pages) URL.revokeObjectURL(p.url);
    },
    [pages],
  );

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!home) return <WriteSkeleton byPhoto={byPhoto} />;
  const { limits } = home;
  const size = text.replace(/\s/g, '').length;

  const fail = (e: unknown) => {
    if (isLocked(e)) refresh();
    else toast((e as Error).message, 'err');
  };
  const add = async (files: FileList) => {
    const room = limits.pages - pages.length;
    const list = [...files].slice(0, room);
    if (files.length > room) toast(`最多 ${limits.pages} 页`, 'err');
    const shrunk: Photo[] = [];
    for (const f of list) {
      try {
        shrunk.push(await shrinkPhoto(f));
      } catch (e) {
        toast((e as Error).message, 'err');
      }
    }
    setPages((p) => [...p, ...shrunk]);
  };
  const ocr = async () => {
    setBusy('ocr');
    try {
      const r = await readPages(pages.map((p) => p.blob));
      setText(r.text);
      setRead(true);
    } catch (e) {
      fail(e);
    } finally {
      setBusy('');
    }
  };
  const send = async () => {
    setBusy('send');
    try {
      const r = await submitEssay({ title: title.trim(), grade, text, source: byPhoto ? 'photo' : 'text' });
      navigate(`/s/essay/r/${r.id}`, { replace: true });
    } catch (e) {
      fail(e);
      setBusy('');
    }
  };

  return (
    <div className="r-page es-page">
      <NavBar title={byPhoto ? '拍作文' : '输入作文'} />
      <div className="r-scroll">
        {byPhoto && !read && (
          <div className="r-card kd-rise">
            <p className="es-tip">一页拍一张，拍正、拍清楚，按顺序加进来。认好字后你可以再改。</p>
            <div className="es-pages">
              {pages.map((p, i) => (
                <figure key={p.url} className="es-page-shot">
                  <img src={p.url} alt={`第 ${i + 1} 页`} />
                  <figcaption>第 {i + 1} 页</figcaption>
                  <button
                    type="button"
                    aria-label="删掉这页"
                    onClick={() => setPages((list) => list.filter((x) => x !== p))}
                    disabled={!!busy}
                  >
                    <X size={14} />
                  </button>
                </figure>
              ))}
              {pages.length < limits.pages && (
                <button type="button" className="es-page-add" onClick={() => input.current?.click()} disabled={!!busy}>
                  {pages.length ? <ImagePlus size={26} /> : <Camera size={26} />}
                  <span>{pages.length ? '再加一页' : '拍第一页'}</span>
                </button>
              )}
            </div>
            <Button block onClick={ocr} loading={busy === 'ocr'} disabled={!pages.length}>
              <ScanText size={18} />
              {busy === 'ocr' ? '正在认字，每页几秒…' : '认出作文的字'}
            </Button>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files?.length) add(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        )}

        {read && (
          <div className="r-card kd-rise">
            <label className="kd-field">
              <span>作文题目</span>
              <input
                className="kd-input"
                maxLength={limits.title_max}
                placeholder="比如：秋天的公园"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className="kd-field">
              <span>年级</span>
              <div className="kd-chips">
                {home.grades.map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={`kd-chip ${g === grade ? 'on' : ''}`}
                    onClick={() => setGrade(g)}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
            <label className="kd-field">
              <span>作文正文{byPhoto && '（认出来的字，认错的地方改一改）'}</span>
              <textarea
                className="kd-textarea es-text"
                rows={12}
                maxLength={limits.text_max}
                placeholder="一段一行，段和段之间换行"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <small className={`es-count ${size < limits.text_min ? 'low' : ''}`}>
                {size} 字{size < limits.text_min && `，至少 ${limits.text_min} 字才能批改`}
              </small>
            </label>
            <Button
              block
              onClick={send}
              loading={busy === 'send'}
              disabled={!title.trim() || size < limits.text_min || size > limits.text_max}
            >
              交给老师批改
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 交作文：拍照时是说明 + 「拍第一页」格 + 认字按钮；输入时是题目框、年级一排、正文大框和字数、交给老师按钮 */
function WriteSkeleton({ byPhoto }: { byPhoto: boolean }) {
  return (
    <div className="r-page es-page">
      <NavBar title={byPhoto ? '拍作文' : '输入作文'} />
      <Skeleton className="r-scroll">
        {byPhoto ? (
          <div className="r-card">
            <p className="es-tip">一页拍一张，拍正、拍清楚，按顺序加进来。认好字后你可以再改。</p>
            <div className="es-pages">
              <Sk w="100%" r={12} style={{ aspectRatio: '3 / 4' }} />
            </div>
            <Sk w="100%" h={44} r={12} />
          </div>
        ) : (
          <div className="r-card">
            <div className="kd-field">
              <span>作文题目</span>
              <Sk w="100%" h={50} r={12} />
            </div>
            <div className="kd-field">
              <span>年级</span>
              <div className="kd-chips">
                {[64, 64, 64, 64, 64, 64].map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
                  <Sk key={i} w={w} h={36} r={18} />
                ))}
              </div>
            </div>
            <div className="kd-field">
              <span>作文正文</span>
              <Sk w="100%" h={240} r={12} />
              <Sk w={40} h={12} style={{ justifySelf: 'end' }} />
            </div>
            <Sk w="100%" h={44} r={12} />
          </div>
        )}
      </Skeleton>
    </div>
  );
}
