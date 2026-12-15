import { ArrowUpRight, Bookmark, ChevronRight, Laptop, Sparkles, Sprout } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getResident } from '../../bind/api';
import { type Guide, stages } from './digitalGuide';

const guides = stages.flatMap((stage) => stage.guides.map((g) => ({ ...g, stage: stage.id })));

function readSaved(key: string) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? guides.filter((g) => value.includes(g.id)).map((g) => g.id) : [];
  } catch {
    return [];
  }
}

/** 只在当前设备保存公开练习 ID。身份未就绪或存储不可用时，保留本次打开期间的选择。 */
function useSavedGuides() {
  const [shelf, setShelf] = useState<{ key?: string; ids: string[] }>({ ids: [] });
  useEffect(() => {
    const controller = new AbortController();
    getResident(controller.signal).then(
      ({ id }) => {
        if (controller.signal.aborted || !Number.isSafeInteger(id) || id <= 0) return;
        const key = `hys-digital-opc:bookmarks:v1:${id}`;
        const saved = readSaved(key);
        setShelf((prev) => ({ key, ids: [...new Set([...saved, ...prev.ids])] }));
      },
      () => {},
    );
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!shelf.key) return;
    try {
      localStorage.setItem(shelf.key, JSON.stringify(shelf.ids));
    } catch {
      setShelf({ ids: shelf.ids });
    }
  }, [shelf]);
  const toggle = (id: string) =>
    setShelf((prev) => ({
      ...prev,
      ids: prev.ids.includes(id) ? prev.ids.filter((i) => i !== id) : [...prev.ids, id],
    }));
  return { saved: shelf.ids, persistent: !!shelf.key, toggle };
}

export function DigitalOpc({ drawing }: { drawing: boolean }) {
  const { saved, persistent, toggle } = useSavedGuides();
  const [stage, setStage] = useState(stages[0]);
  const [favorites, setFavorites] = useState(false);
  const [detail, setDetail] = useState<Guide>();
  const items = guides.filter((g) => (favorites ? saved.includes(g.id) : g.stage === stage.id));
  return (
    <div className="opc-home-v2 dop-page">
      <div className="dop-scroll">
        <header className="dop-heading">
          <h1>OPC 成长中心</h1>
          <button
            type="button"
            className="dop-bookmarks"
            aria-pressed={favorites}
            onClick={() => setFavorites(!favorites)}
          >
            <Bookmark size={16} fill={favorites ? 'currentColor' : 'none'} aria-hidden />
            {favorites ? '返回路径' : '我的收藏'}
          </button>
        </header>
        {!favorites && (
          <section className="dop-hero">
            <div className="dop-copy">
              <span className="dop-label">个人创业 · AI 实践</span>
              <h2>一个人，也能做项目</h2>
              <p>从第一件 AI 作品，到独立交付。</p>
              <button type="button" className="dop-start" onClick={() => setDetail(guides[0])}>
                开始学习
                <ArrowUpRight size={16} aria-hidden />
              </button>
            </div>
            <div className="opc-intro-art" aria-hidden>
              <span className="opc-art-board">
                <Laptop />
              </span>
              <span className="opc-art-spark">
                <Sparkles />
              </span>
              <span className="opc-art-leaf">
                <Sprout />
              </span>
            </div>
          </section>
        )}
        {!favorites && (
          <nav className="dop-path" aria-label="OPC 成长路径">
            {stages.map((s) => (
              <button key={s.id} type="button" data-stage={s.id} aria-pressed={s === stage} onClick={() => setStage(s)}>
                <span className="dop-icon" aria-hidden>
                  <s.icon size={22} strokeWidth={1.9} />
                </span>
                <b>{s.name}</b>
              </button>
            ))}
          </nav>
        )}
        <section className="dop-module">
          <header className="dop-module-head">
            <h2 aria-live="polite">{favorites ? '我的收藏' : stage.name}</h2>
            <span className="dop-counter">
              {favorites ? `${items.length} 项` : `0${stages.indexOf(stage) + 1} / 06`}
            </span>
          </header>
          <p className="dop-desc">
            {favorites
              ? persistent
                ? '仅保存在当前设备，切换账号后分开显示。'
                : '收藏暂时只在本次打开时保留。'
              : stage.description}
          </p>
          {items.length === 0 ? (
            <div className="dop-empty">
              <Bookmark size={28} aria-hidden />
              <h3>还没有收藏</h3>
              <p>点练习旁的书签，就能在这里找到它。</p>
              <button type="button" className="dop-start" onClick={() => setFavorites(false)}>
                查看成长路径
              </button>
            </div>
          ) : (
            <div className="dop-items">
              {items.map((g) => (
                <article className="dop-card" data-stage={g.stage} key={g.id}>
                  <button type="button" className="dop-open" onClick={() => setDetail(g)}>
                    <span className="dop-thumb" aria-hidden>
                      <g.icon size={22} />
                    </span>
                    <span className="dop-body">
                      <small>{g.kind}</small>
                      <b>{g.title}</b>
                      <span>{g.intro}</span>
                    </span>
                    <ChevronRight size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="dop-save"
                    aria-label={`收藏：${g.title}`}
                    aria-pressed={saved.includes(g.id)}
                    onClick={() => toggle(g.id)}
                  >
                    <Bookmark size={19} fill={saved.includes(g.id) ? 'currentColor' : 'none'} aria-hidden />
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
      {detail && (
        <GuideDialog
          guide={detail}
          drawing={drawing}
          close={() => setDetail(undefined)}
          selected={saved.includes(detail.id)}
          toggle={() => toggle(detail.id)}
        />
      )}
    </div>
  );
}

function GuideDialog({
  guide,
  drawing,
  selected,
  toggle,
  close,
}: {
  guide: Guide;
  drawing: boolean;
  selected: boolean;
  toggle: () => void;
  close: () => void;
}) {
  const nav = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [copyLabel, setCopyLabel] = useState('复制模板');
  useLayoutEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const copy = async () => {
    if (!guide.template) return;
    try {
      await navigator.clipboard.writeText(guide.template);
      setCopyLabel('已复制');
    } catch {
      setCopyLabel('请长按上方文字复制');
    }
  };
  return (
    <dialog
      className="cm-sheet dop-dialog"
      ref={dialog}
      aria-label={guide.title}
      onCancel={close}
      onPointerDown={(e) => {
        if (e.currentTarget === e.target && e.clientY < e.currentTarget.getBoundingClientRect().top) close();
      }}
    >
      <i className="cm-sheet-grab" aria-hidden />
      <h3>{guide.title}</h3>
      <div className="dop-details">
        <span className="dop-kind">{guide.kind}</span>
        <p>{guide.intro}</p>
        <ol>
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {guide.template && (
          <blockquote>
            <p>{guide.template}</p>
            <button type="button" onClick={copy} aria-live="polite">
              {copyLabel}
            </button>
          </blockquote>
        )}
        <div className="dop-outcome">
          <b>完成目标</b>
          <p>{guide.outcome}</p>
        </div>
        <div className="dop-actions">
          <button type="button" className="dop-start" aria-pressed={selected} onClick={toggle}>
            <Bookmark size={16} fill={selected ? 'currentColor' : 'none'} aria-hidden />
            {selected ? '已收藏' : '收藏练习'}
          </button>
          {drawing && guide.drawing && (
            <button
              type="button"
              className="dop-secondary"
              onClick={() => {
                close();
                nav('/s/drawing/');
              }}
            >
              去 AI 绘画
              <ArrowUpRight size={15} aria-hidden />
            </button>
          )}
        </div>
      </div>
      <button type="button" className="cm-sheet-cancel" onClick={close}>
        关闭
      </button>
    </dialog>
  );
}
