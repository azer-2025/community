import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { BASE, copyText, deleteDraft, getDraft } from '../api';
import { rise } from '../parts';

/** 起草结果：主题（邮件）、正文，一键复制（末尾带 AI 生成标识），删掉。 */
export default function DraftView() {
  const id = Number(useParams().id);
  const [d, reload, error] = useLoad(() => getDraft(id), [id]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const copy = async () => {
    if (!d) return;
    try {
      await copyText(d.copy);
      toast('复制好了，去微信或邮箱里粘贴');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const remove = async () => {
    if (!window.confirm('删掉这份草稿？')) return;
    setBusy(true);
    try {
      await deleteDraft(id);
      navigate(`${BASE}/draft`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page as-page">
      <NavBar title="草稿" />
      <div className="r-scroll as-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !d ? (
          <Loading />
        ) : (
          <>
            <div className="as-meta as-draft-meta as-in" style={rise(0)}>
              <span className="as-tag">{d.kind_name}</span>
              <span className="as-tag gray">{d.scene_name}</span>
              {d.to && <span>给 {d.to}</span>}
            </div>
            <div className="as-out as-in" style={rise(1)}>
              <div className="as-out-head">
                {d.subject ? `主题：${d.subject}` : '正文'}
                <span className="as-ai">{d.label}</span>
              </div>
              <div className="as-out-text">{d.content}</div>
            </div>
            <p className="as-note">【】里是要您自己补的内容，复制后改一下再发。AI 只按您给的要点写，发之前读一遍。</p>
            <div className="as-out as-points as-in" style={rise(2)}>
              <div className="as-out-head">您给的要点</div>
              <div className="as-out-text">{d.points}</div>
            </div>
          </>
        )}
      </div>
      {d && (
        <div className="as-bar">
          <Button kind="ghost" onClick={remove} loading={busy}>
            <Trash2 size={18} />
            删除
          </Button>
          <Button onClick={copy}>
            <Copy size={18} />
            复制
          </Button>
        </div>
      )}
    </div>
  );
}
