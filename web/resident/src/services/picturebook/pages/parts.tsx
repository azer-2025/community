import { BookHeart, ChevronLeft, ChevronRight, ImageOff, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pill } from '../../../components';
import { speak, stopSpeaking } from '../../../kids/api';
import type { Book } from '../api';

const STATUS: Record<Book['status'], [string, 'blue' | 'green' | 'red' | 'orange' | 'gray']> = {
  writing: ['在写故事', 'blue'],
  drawing: ['在画插图', 'blue'],
  done: ['', 'green'],
  failed: ['没做出来', 'red'],
  blocked: ['换个故事吧', 'orange'],
};

/** 书架上的一本：封面（第一张插图，没有就用书名做封面）、书名、状态。 */
export function BookTile({ b, to }: { b: Book; to: string }) {
  const [label, tone] = STATUS[b.status];
  return (
    <Link to={to} className="pb-tile kd-rise">
      <span className="pb-cover">
        {b.cover ? (
          <img src={b.cover} alt="" />
        ) : (
          <span className="pb-cover-blank">
            <BookHeart size={28} strokeWidth={1.6} />
            <b>{b.title}</b>
          </span>
        )}
      </span>
      <strong>{b.title}</strong>
      <small>
        {b.theme} · {b.hero}
      </small>
      {label ? (
        <Pill tone={tone}>{label}</Pill>
      ) : b.read ? (
        <Pill tone="green">读完了</Pill>
      ) : (
        <Pill tone="gray">还没读完</Pill>
      )}
    </Link>
  );
}

/** 翻页阅读：一页一张插图一段文字，可以朗读（浏览器自带的中文朗读）、自动读。读到最后一页显示 onEnd 给的内容。 */
export function Reader({ book, end }: { book: Book; end: ReactNode }) {
  const pages = book.pages ?? [];
  const [at, setAt] = useState(0);
  const [auto, setAuto] = useState(false);
  const last = at >= pages.length;
  const page = pages[at];

  useEffect(() => {
    if (auto && page) speak(page.text, 'zh-CN');
  }, [auto, page]);
  useEffect(() => () => stopSpeaking(), []);
  const toggleAuto = () => {
    if (auto) stopSpeaking();
    setAuto(!auto);
  };

  return (
    <div className="pb-reader">
      {!last && page ? (
        <div key={page.no} className="pb-page kd-rise">
          <div className="pb-art">
            {page.image ? (
              <img src={page.image} alt={`第 ${page.no} 页插图`} />
            ) : page.status === 'queued' ? (
              <span className="pb-art-wait">
                <span className="r-spinner" />
                插图正在画…
              </span>
            ) : (
              <span className="pb-art-wait">
                <ImageOff size={26} />
                这页插图还没画出来
              </span>
            )}
          </div>
          <p className="pb-text">{page.text}</p>
          <div className="pb-tools">
            <button type="button" onClick={() => speak(page.text, 'zh-CN')}>
              <Volume2 size={18} />
              读给我听
            </button>
            <button type="button" className={auto ? 'on' : ''} onClick={toggleAuto}>
              {auto ? <Volume2 size={18} /> : <VolumeX size={18} />}
              翻页自动读
            </button>
          </div>
        </div>
      ) : (
        end
      )}
      <div className="pb-nav">
        <button type="button" aria-label="上一页" disabled={at === 0} onClick={() => setAt(at - 1)}>
          <ChevronLeft size={24} />
        </button>
        <span className="pb-dots">
          {pages.map((p, i) => (
            <i key={p.no} className={i === at ? 'on' : ''} />
          ))}
          <i className={last ? 'on end' : 'end'} />
        </span>
        <button type="button" aria-label="下一页" disabled={last} onClick={() => setAt(at + 1)}>
          <ChevronRight size={24} />
        </button>
      </div>
      <p className="pb-ai">
        <Sparkles size={12} />
        故事和插图都是 {book.ai_label}
      </p>
    </div>
  );
}
