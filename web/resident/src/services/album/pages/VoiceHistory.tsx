import { ChevronRight, History, Images, MessageCirclePlus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, useToast } from '../../../components';
import { NavBar } from '../AlbumNavBar';
import { Sheet } from '../sheet';
import {
  deleteVoiceSession,
  MAX_VOICE_SESSIONS,
  newVoiceSessionId,
  readVoiceSessions,
  useVoiceOwner,
} from '../voiceHistory';

const updated = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function Conversations({ residentId }: { residentId: number }) {
  const toast = useToast();
  const [sessions, setSessions] = useState(() => readVoiceSessions(residentId));
  const [removing, setRemoving] = useState<string>();
  useEffect(() => {
    const refresh = () => setSessions(readVoiceSessions(residentId));
    window.addEventListener('storage', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [residentId]);

  if (!sessions.length) {
    return (
      <div className="album-empty">
        <History aria-hidden size={40} strokeWidth={1.6} />
        <p>还没有对话记录</p>
        <small>新建会话，试着问问“去年春天拍了哪些照片？”</small>
      </div>
    );
  }

  function remove() {
    if (!removing) return;
    const ok = deleteVoiceSession(residentId, removing);
    setSessions(readVoiceSessions(residentId));
    setRemoving(undefined);
    if (ok) toast('已删除这段对话');
    else toast('未能删除，请重试', 'err');
  }

  return (
    <>
      <section aria-label="最近对话" className="r-card" style={{ paddingBlock: 0 }}>
        {sessions.map(({ id, updatedAt, messages }, index) => {
          const question = messages.find((m) => m.role === 'user') ?? messages[0];
          return (
            <div
              key={id}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--sp-2)',
                borderTop: index ? '1px solid var(--sep)' : undefined,
              }}
            >
              <Link
                to={`/s/album/?voice=${id}`}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 'var(--sp-2)',
                  paddingBlock: 'var(--sp-4)',
                }}
              >
                <span className="album-vc-tx">
                  <b>{question.text}</b>
                  <small style={{ color: 'var(--label2)' }}>
                    <time dateTime={new Date(updatedAt).toISOString()}>{updated.format(updatedAt)}</time>
                    {' · '}
                    {messages.length} 条
                  </small>
                </span>
                <ChevronRight size={18} color="var(--label3)" style={{ flex: 'none' }} aria-hidden />
              </Link>
              <button
                type="button"
                className="album-add"
                style={{ color: 'var(--label2)' }}
                aria-label={`删除第 ${index + 1} 段对话`}
                onClick={() => setRemoving(id)}
              >
                <Trash2 size={19} aria-hidden />
              </button>
            </div>
          );
        })}
      </section>
      {removing && (
        <Sheet title="删除这段对话？" className="album-history-dialog" onClose={() => setRemoving(undefined)}>
          <p className="album-sheet-p">本机上的这段文字记录将无法恢复。相册里的照片不受影响。</p>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setRemoving(undefined)}>
              取消
            </Button>
            <Button kind="danger" onClick={remove}>
              删除
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}

export default function VoiceHistory() {
  const residentId = useVoiceOwner();
  const navigate = useNavigate();
  return (
    <div className="r-page album-rel album-voice-history" style={{ width: 'min(100%, 640px)', marginInline: 'auto' }}>
      <NavBar
        title="会话历史"
        right={
          <Link className="album-add" to="/s/album/" aria-label="返回 AI 相册">
            <Images aria-hidden size={22} />
          </Link>
        }
      />
      <div className="r-scroll">
        <div style={{ margin: 'var(--sp-4) var(--sp-4) 0' }}>
          <Button block onClick={() => navigate(`/s/album/?voice=${newVoiceSessionId()}`)}>
            <MessageCirclePlus size={20} aria-hidden /> 新会话
          </Button>
        </div>
        {residentId === undefined ? (
          <p className="album-who" role="status">
            正在读取本机记录…
          </p>
        ) : residentId === null ? (
          <p className="album-who" role="status">
            暂时无法确认居民身份，不会读取或保存对话。请确认登录后再试。
          </p>
        ) : (
          <>
            <p className="album-who">仅在本机保留此账号最近 {MAX_VOICE_SESSIONS} 段对话的文字，不保存录音或照片。</p>
            <Conversations key={residentId} residentId={residentId} />
          </>
        )}
      </div>
    </div>
  );
}
