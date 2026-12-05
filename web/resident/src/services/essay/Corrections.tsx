import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Empty, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../components';
import { type EssayCorrection, essayCorrections, markCorrectionReviewed } from './api';
import './corrections.css';

export default function EssayCorrections({ childId }: { childId?: number }) {
  const [previous, setPrevious] = useState<number[]>([]);
  const before = previous.at(-1);
  return (
    <section className="es-corrections" aria-label="作文错题">
      <h3 className="r-sec-title">作文错题</h3>
      <CorrectionsPage
        key={before ?? 'first'}
        childId={childId}
        before={before}
        onNext={(cursor) => setPrevious((pages) => [...pages, cursor])}
        onPrevious={before === undefined ? undefined : () => setPrevious((pages) => pages.slice(0, -1))}
      />
    </section>
  );
}

function CorrectionsPage({
  childId,
  before,
  onPrevious,
  onNext,
}: {
  childId?: number;
  before?: number;
  onPrevious?: () => void;
  onNext: (cursor: number) => void;
}) {
  const [page, reload, error] = useLoad(() => essayCorrections(childId, before), [childId, before]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!page)
    return (
      <Skeleton>
        <div className="r-card">
          <Sk w="60%" h={18} />
          <Sk w="44%" h={14} style={{ marginTop: 9 }} />
        </div>
      </Skeleton>
    );

  return (
    <>
      {page.items.length === 0 && <Empty>还没有作文错题。批改后可以把想复习的条目存到这里。</Empty>}
      {page.items.map((item) => (
        <CorrectionCard key={item.id} item={item} childId={childId} />
      ))}
      <div className="es-correction-pages">
        {onPrevious && (
          <Button kind="ghost" onClick={onPrevious}>
            上一页
          </Button>
        )}
        {page.next !== null && (
          <Button
            kind="ghost"
            onClick={() => {
              if (page.next !== null) onNext(page.next);
            }}
          >
            下一页
          </Button>
        )}
      </div>
    </>
  );
}

function CorrectionCard({ item, childId }: { item: EssayCorrection; childId?: number }) {
  const toast = useToast();
  const [reviewed, setReviewed] = useState(Boolean(item.reviewed_at));
  const [saving, setSaving] = useState(false);
  const review = async () => {
    setSaving(true);
    try {
      await markCorrectionReviewed(item.id);
      setReviewed(true);
    } catch (error) {
      toast((error as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };
  const source =
    childId === undefined ? `/s/essay/r/${item.review_id}` : `/s/essay/child/${childId}/r/${item.review_id}`;

  return (
    <details className="r-card es-correction">
      <summary>
        <span>
          <strong>{item.wrong}</strong>
          <small>
            {item.title} · {item.kind}
          </small>
        </span>
        <Pill tone={reviewed ? 'green' : 'orange'}>{reviewed ? '已复习' : '待复习'}</Pill>
        <ChevronDown size={18} aria-hidden />
      </summary>
      <dl>
        <dt>原文</dt>
        <dd>{item.wrong}</dd>
        <dt>改正建议</dt>
        <dd>{item.right}</dd>
        {item.why && (
          <>
            <dt>讲解</dt>
            <dd>{item.why}</dd>
          </>
        )}
      </dl>
      <div className="es-correction-actions">
        <Link to={source} className="r-btn ghost">
          查看原批改
        </Link>
        {childId === undefined && !reviewed && (
          <Button onClick={review} loading={saving}>
            标记已复习
          </Button>
        )}
      </div>
    </details>
  );
}
