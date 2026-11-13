import { Copy, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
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
          <DraftViewSkeleton />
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

/** 草稿结果骨架：类型/场景小标签 + 发给谁、正文框（主题一行 + AI 标识 + 称呼、正文、结尾、落款几段）、提示两行、要点框（两行） */
function DraftViewSkeleton() {
  return (
    <Skeleton>
      <div className="as-meta as-draft-meta">
        <Sk w={44} h={22} r={11} className="as-sk-tint" />
        <Sk w={44} h={22} r={11} />
        <Sk w={60} h={13} />
      </div>
      <div className="as-out">
        <div className="as-out-head">
          <Sk w="54%" h={15} />
          <Sk w={64} h={22} r={11} className="as-sk-chip" />
        </div>
        {[['30%'], ['92%', '96%', '88%', '50%'], ['40%'], ['24%', '22%']].map((ws, i) => (
          <SkText key={ws[0]} widths={ws} size={17} gap={13} style={{ marginTop: i ? 43 : 6 }} />
        ))}
      </div>
      <SkText widths={['94%', '60%']} size={13} gap={8} style={{ margin: '16px 20px 0' }} />
      <div className="as-out">
        <div className="as-out-head">
          <Sk w={90} h={15} />
        </div>
        <SkText widths={['90%', '50%']} size={15} gap={12} />
      </div>
    </Skeleton>
  );
}
