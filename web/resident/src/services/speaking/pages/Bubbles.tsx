import { Keyboard, Volume2 } from 'lucide-react';
import { Emoji } from '../../../components';
import { speak } from '../../../kids/api';
import type { Turn } from '../api';

/** 一次练习的对话：角色说的英文（能点喇叭再听）、中文意思、「你可以这样说」；孩子说的逐词对照、纠错、得分。 */
export function Bubbles({ turns, canListen = true }: { turns: Turn[]; canListen?: boolean }) {
  return (
    <div className="sp-talk">
      {turns.map((t) =>
        t.role === 'ai' ? <AiBubble key={t.id} t={t} canListen={canListen} /> : <KidBubble key={t.id} t={t} />,
      )}
    </div>
  );
}

function AiBubble({ t, canListen }: { t: Turn; canListen: boolean }) {
  return (
    <div className="sp-ai kd-rise">
      <div className="sp-bubble">
        <p className="sp-en">{t.text}</p>
        {t.text_zh && <p className="sp-zh">{t.text_zh}</p>}
        {canListen && !t.blocked && (
          <button type="button" className="sp-listen" onClick={() => speak(t.text, 'en-US')} aria-label="再听一遍">
            <Volume2 size={18} />
          </button>
        )}
      </div>
      {t.sample && (
        <div className="sp-sample">
          <Emoji e="💡" size={16} />
          <span>
            你可以这样说：<b>{t.sample}</b>
          </span>
          {canListen && (
            <button type="button" onClick={() => speak(t.sample, 'en-US')} aria-label="听听这句">
              <Volume2 size={15} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function KidBubble({ t }: { t: Turn }) {
  if (t.blocked)
    return (
      <div className="sp-kid kd-rise">
        <div className="sp-bubble muted">{t.text}</div>
      </div>
    );
  const missed = t.words.filter((w) => !w.ok).length;
  return (
    <div className="sp-kid kd-rise">
      <div className="sp-bubble">
        <p className="sp-en">
          {t.via === 'text' && <Keyboard size={14} className="sp-via" />}
          {t.text}
        </p>
        {t.score !== null && <span className="sp-turn-score">{t.score} 分</span>}
      </div>
      {(t.words.length > 0 || t.errors.length > 0) && (
        <div className="sp-check">
          {t.words.length > 0 && (
            <>
              <small>{missed ? '对照「你可以这样说」，红色的词没听到，再读一读：' : '每个词都说到了，真棒！'}</small>
              <p className="sp-words">
                {t.words.map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 同一句里的词可能重复，按位置排
                  <span key={i} className={w.ok ? '' : 'miss'}>
                    {w.w}
                  </span>
                ))}
              </p>
            </>
          )}
          {t.errors.map((e) => (
            <div key={e.wrong + e.right} className="sp-err">
              <span>
                <s>{e.wrong}</s> → <b>{e.right}</b>
              </span>
              {e.why && <small>{e.why}</small>}
            </div>
          ))}
          {t.errors.length > 0 && t.better && (
            <div className="sp-better">
              <Emoji e="✅" size={16} />
              <span>
                更好的说法：<b>{t.better}</b>
              </span>
              <button type="button" onClick={() => speak(t.better, 'en-US')} aria-label="听听这句">
                <Volume2 size={15} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
