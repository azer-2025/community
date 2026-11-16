import { Camera, ChevronRight, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, shrinkPhoto, useLoad, useToast } from '../../../components';
import { BASE, dateText, getResume, getReviews, ocrResume, reviewResume, saveResume } from '../api';
import { rise } from '../parts';

const TEMPLATE = `姓名：
电话：
求职意向：
工作经历：
（哪年到哪年，在哪里，做什么）
技能：
自我评价：`;

/** 我的简历：在线填写或拍纸质简历识别成文字，保存；按想找的方向让 AI 优化。下面是优化过的记录。 */
export default function Resume() {
  const [resume, reload, error] = useLoad(getResume);
  const [reviews] = useLoad(getReviews);
  const [text, setText] = useState<string>();
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (resume && text === undefined) setText(resume.content);
  }, [resume, text]);

  const dirty = resume !== undefined && text !== undefined && text.trim() !== resume.content;

  const save = async () => {
    setBusy('save');
    try {
      await saveResume(text ?? '');
      toast('保存好了');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const shoot = async (f: File | undefined) => {
    if (!f) return;
    setBusy('ocr');
    try {
      const photo = await shrinkPhoto(f);
      URL.revokeObjectURL(photo.url);
      const got = await ocrResume(photo.blob);
      setText((t) => (t?.trim() ? `${t.trim()}\n\n${got.text}` : got.text));
      toast('认出来了，核对一下再保存');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
      if (file.current) file.current.value = '';
    }
  };

  const optimize = async () => {
    setBusy('review');
    try {
      if (dirty) await saveResume(text ?? '');
      const rv = await reviewResume(target.trim());
      navigate(`${BASE}/review/${rv.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <div className="r-page jb-page">
      <NavBar title="我的简历" />
      <div className="r-scroll jb-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !resume || text === undefined ? (
          <ResumeSkeleton />
        ) : (
          <>
            <div className="jb-tools jb-in" style={rise(0)}>
              <button type="button" onClick={() => file.current?.click()} disabled={busy === 'ocr'}>
                <Camera size={18} />
                {busy === 'ocr' ? '正在识别…' : '拍纸质简历'}
              </button>
              {!text.trim() && (
                <button type="button" onClick={() => setText(TEMPLATE)}>
                  用模板填
                </button>
              )}
              <input ref={file} type="file" accept="image/*" hidden onChange={(e) => shoot(e.target.files?.[0])} />
            </div>
            <div className="jb-form jb-in" style={rise(1)}>
              <label className="jb-field">
                <textarea
                  className="jb-resume"
                  value={text}
                  maxLength={resume.max}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="把您的经历写下来：做过什么工作、会什么、想找什么样的工作。不会写也没关系，写几句大白话，AI 帮您改。"
                  aria-label="简历内容"
                />
                <small className="jb-count">
                  {resume.updated_at ? `上次保存 ${dateText(resume.updated_at)} · ` : ''}
                  {text.length}/{resume.max}
                </small>
              </label>
            </div>
            <div className="jb-sec">
              <h3>AI 简历优化</h3>
            </div>
            <div className="jb-form">
              <label className="jb-field">
                <span>想找什么方向（可不填）</span>
                <input
                  value={target}
                  maxLength={40}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="比如：行政文员、客服"
                />
                <small>AI 会打分、给修改建议，再给一份改写版本；只用您写的经历，不编造。</small>
              </label>
              <Button block className="jb-solid" onClick={optimize} loading={busy === 'review'} disabled={!text.trim()}>
                <Sparkles size={18} />
                {busy === 'review' ? 'AI 正在看简历…' : '帮我优化'}
              </Button>
            </div>
            {reviews && reviews.items.length > 0 && (
              <>
                <div className="jb-sec">
                  <h3>
                    优化记录<em>{reviews.items.length}</em>
                  </h3>
                </div>
                <div className="jb-list">
                  {reviews.items.map((r, k) => (
                    <Link key={r.id} to={`${BASE}/review/${r.id}`} className="jb-card jb-in" style={rise(k)}>
                      <span className="jb-card-top">
                        <b>{r.target ? `按「${r.target}」优化` : '简历优化'}</b>
                        <span className="jb-score">{r.score} 分</span>
                      </span>
                      <p>{r.summary}</p>
                      <span className="jb-meta">
                        {dateText(r.created_at)}
                        {r.adopted && <span className="jb-tag">已采用</span>}
                        <ChevronRight size={17} className="jb-go" />
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
            <p className="jb-note">拍的照片只用来识别文字，识别完就删掉，不会保存。</p>
          </>
        )}
      </div>
      {!resume && !error && (
        <div className="jb-bar">
          <Button disabled>已保存</Button>
        </div>
      )}
      {resume && (
        <div className="jb-bar">
          <Button onClick={save} loading={busy === 'save'} disabled={!dirty}>
            {dirty ? '保存简历' : '已保存'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 简历还没回来：「拍纸质简历」按钮照常（还不能点），简历大框里几行字、保存时间和字数；下面「AI 简历优化」照常（还不能点） */
function ResumeSkeleton() {
  return (
    <Skeleton>
      <div className="jb-tools">
        <button type="button" disabled>
          <Camera size={18} />
          拍纸质简历
        </button>
      </div>
      <div className="jb-form">
        <div className="jb-field">
          <div className="jb-sk-resume">
            <SkText
              widths={['74%', '62%', '30%', '96%', '70%', '96%', '30%', '92%', '38%', '78%']}
              size={15}
              gap={12}
            />
          </div>
          <Sk w={180} h={13} className="jb-count" />
        </div>
      </div>
      <div className="jb-sec">
        <h3>AI 简历优化</h3>
      </div>
      <div className="jb-form">
        <label className="jb-field">
          <span>想找什么方向（可不填）</span>
          <input disabled placeholder="比如：行政文员、客服" />
          <small>AI 会打分、给修改建议，再给一份改写版本；只用您写的经历，不编造。</small>
        </label>
        <Button block className="jb-solid" disabled>
          <Sparkles size={18} />
          帮我优化
        </Button>
      </div>
    </Skeleton>
  );
}
