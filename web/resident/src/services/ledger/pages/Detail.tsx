import { Fragment, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteEntry, getEntry, yuan } from '../api';

/** 这一笔还没回来：居中的收支·分类胶囊和大金额、五行明细（日期、商家、备注、怎么记的、谁记的）、底部删除/修改 */
function EntrySkeleton() {
  return (
    <>
      <Skeleton className="r-scroll lg-scroll">
        <div className="lg-detail-amt">
          <Sk w={110} h={22} r={11} style={{ margin: '0 auto' }} />
          <Sk w={180} h={36} r={9} style={{ margin: '14px auto 4px' }} />
        </div>
        <div className="r-card">
          <dl className="lg-kv">
            {[
              ['日期', 110],
              ['商家', 80],
              ['备注', 40],
              ['怎么记的', 70],
              ['谁记的', 56],
            ].map(([k, w]) => (
              <Fragment key={k}>
                <dt>{k}</dt>
                <dd>
                  <Sk w={w} h={17} r={6} style={{ margin: '3px 0' }} />
                </dd>
              </Fragment>
            ))}
          </dl>
        </div>
      </Skeleton>
      <div className="lg-actions">
        <Button kind="ghost" disabled>
          删除
        </Button>
        <Button disabled>修改</Button>
      </div>
    </>
  );
}

/** 一笔账的详情：谁记的、从哪来的；改、删（同户成员都能改）。 */
export default function Detail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [e, reload, error] = useLoad(() => getEntry(id), [id]);
  const [busy, setBusy] = useState(false);
  const remove = () => {
    if (!window.confirm('删掉这一笔？同户的家人也会看不到。')) return;
    setBusy(true);
    deleteEntry(id).then(
      () => {
        toast('删掉了');
        navigate(BASE, { replace: true });
      },
      (err: Error) => {
        setBusy(false);
        toast(err.message, 'err');
      },
    );
  };
  return (
    <div className="r-page lg-page">
      <NavBar title="这一笔" />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !e ? (
        <EntrySkeleton />
      ) : (
        <>
          <div className="r-scroll lg-scroll">
            <div className="lg-detail-amt">
              <Pill tone={e.kind === 'income' ? 'green' : 'gray'}>
                {e.kind === 'income' ? '收入' : '支出'} · {e.category_name}
              </Pill>
              <b>
                {e.kind === 'income' ? '+' : '-'}¥{yuan(e.amount_fen)}
              </b>
            </div>
            <div className="r-card">
              <dl className="lg-kv">
                <dt>日期</dt>
                <dd>{dayText(e.spent_on)}</dd>
                <dt>商家</dt>
                <dd>{e.merchant || '没填'}</dd>
                <dt>备注</dt>
                <dd>{e.note || '没填'}</dd>
                <dt>怎么记的</dt>
                <dd>{e.source_name}</dd>
                <dt>谁记的</dt>
                <dd>{e.by || '家人'}</dd>
              </dl>
            </div>
          </div>
          <div className="lg-actions">
            <Button kind="ghost" loading={busy} onClick={remove}>
              删除
            </Button>
            <Button disabled={busy} onClick={() => navigate(`${BASE}/entry/${id}/edit`)}>
              修改
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
