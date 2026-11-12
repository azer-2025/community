import { Camera, Copy, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { BASE, copyText, deleteRecord, getRecord, type Rec, timeText } from '../api';
import { rise } from '../parts';

/** 一次结果：写作 / 译文 / 润色后的全文（润色另有逐字标出的改动和每处为什么改），复制、删除、再来一次。 */
export default function Result() {
  const id = Number(useParams().id);
  const [rec, reload, error] = useLoad(() => getRecord(id), [id]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const copy = async () => {
    if (!rec) return;
    try {
      await copyText(rec.copy);
      toast('复制好了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const remove = async () => {
    if (!window.confirm('删掉这条记录？')) return;
    setBusy(true);
    try {
      await deleteRecord(id);
      navigate(`${BASE}/history`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page wr-page">
      <NavBar title={rec ? rec.mode_name : '结果'} />
      <div className="r-scroll wr-scroll">
        {error ? <ErrorState message={error} onRetry={reload} /> : !rec ? <Loading /> : <Body rec={rec} />}
      </div>
      {rec && (
        <div className="wr-bar">
          <Button kind="ghost" onClick={remove} loading={busy} aria-label="删除">
            <Trash2 size={18} />
          </Button>
          <Link to={`${BASE}/?m=${rec.mode}`} className="r-btn ghost">
            <RotateCcw size={17} />
            再来一次
          </Link>
          <Button onClick={copy}>
            <Copy size={18} />
            复制
          </Button>
        </div>
      )}
    </div>
  );
}

function Body({ rec }: { rec: Rec }) {
  return (
    <>
      <div className="wr-meta wr-head wr-in" style={rise(0)}>
        <span className="wr-tag">{rec.title}</span>
        {rec.from_photo && (
          <span className="wr-tag gray">
            <Camera size={12} /> 拍照
          </span>
        )}
        <span>{timeText(rec.created_at)}</span>
        <span>约 {rec.tokens} Token</span>
      </div>
      <div className="wr-out wr-in" style={rise(1)}>
        <div className="wr-out-head">
          {rec.mode === 'translate' ? '译文' : rec.mode === 'polish' ? '改好的' : '写好的'}
          <span className="wr-ai">{rec.label}</span>
        </div>
        <div className="wr-out-text">{rec.result}</div>
      </div>
      {rec.mode === 'polish' && (
        <>
          <div className="wr-sec">
            <h3>
              改了哪里<em>{rec.changes.length || ''}</em>
            </h3>
          </div>
          {rec.diff.every((d) => d.op === 'eq') ? (
            <p className="wr-note">没发现要改的地方，原文就挺好。</p>
          ) : (
            <div className="wr-out wr-diff wr-in" style={rise(2)}>
              {rec.diff.map((d, k) => {
                const Tag = d.op === 'del' ? 'del' : d.op === 'ins' ? 'ins' : 'span';
                // biome-ignore lint/suspicious/noArrayIndexKey: 逐字比对出的片段，顺序固定
                return <Tag key={k}>{d.text}</Tag>;
              })}
            </div>
          )}
          {rec.changes.length > 0 && (
            <ul className="wr-changes">
              {rec.changes.map((c, k) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 改动说明按原文顺序，可能有两处一样的
                <li key={k} className="wr-in" style={rise(3 + k)}>
                  <span>
                    <del>{c.from || '（无）'}</del> → <ins>{c.to || '（删掉）'}</ins>
                  </span>
                  {c.why && <small>{c.why}</small>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {rec.mode !== 'polish' && (
        <>
          <div className="wr-sec">
            <h3>{rec.mode === 'write' ? '您给的要点' : '原文'}</h3>
          </div>
          <div className="wr-out wr-src wr-in" style={rise(2)}>
            <div className="wr-out-text">{rec.source}</div>
          </div>
        </>
      )}
      <p className="wr-note">
        {rec.mode === 'write'
          ? '【】里是要您自己补的内容。AI 只按您给的要点写，用之前读一遍。'
          : rec.mode === 'translate'
            ? '机器翻译仅供参考，合同、病历、证件等重要内容请找专业翻译核对。'
            : '删掉的划线、加上的标色。AI 可能改得不合您意，用之前看一眼。'}
        复制的文字末尾会带「（内容由 AI 生成）」。
      </p>
    </>
  );
}
