import { Bell, PencilLine, ReceiptText, Users, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteEntry, getEntry, yuan } from '../api';
import { getEntryNetFen, resolveEntryCategory, useCustomCategories } from '../custom-categories';
import { iconOf } from '../parts';
import { AvatarCircle, type GlassMenuItem, GlassMoreMenu, LedgerHeader, LedgerSheet, TopBannerToast } from '../SplitUi';
import { formatFenFixed, getSplitByEntryId, modeLabel, useSplitPeople } from '../split-store';

function EntrySkeleton() {
  return (
    <Skeleton className="r-scroll sb-scroll">
      <div className="sb-req-hero">
        <Sk w={74} h={74} r={37} style={{ margin: '0 auto' }} />
        <Sk w={96} h={16} r={8} style={{ margin: '14px auto 0' }} />
        <Sk w={180} h={46} r={12} style={{ margin: '10px auto 0' }} />
        <Sk w={140} h={16} r={8} style={{ margin: '12px auto 0' }} />
      </div>
      <div className="sb-card sb-kv-card">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="sb-kv-row">
            <Sk w={64} h={16} r={6} />
            <Sk w={110} h={16} r={6} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/**
 * 账单详情（1:1 复刻截图 2「Split request」+ 视频 00:08–00:10 毛玻璃菜单与顶部提醒胶囊）。
 */
export default function Detail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [e, reload, error] = useLoad(() => getEntry(id), [id]);
  const { people } = useSplitPeople();
  useCustomCategories();
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ id: number; title: string; subtitle: string; badgeChar?: string } | null>(
    null,
  );

  const linkedSplit = e ? getSplitByEntryId(e.id) : undefined;
  const income = e?.kind === 'income';
  const cat = e ? resolveEntryCategory(e) : null;
  const netFen = e ? getEntryNetFen(e) : 0;
  const mealLinked = Boolean((e as unknown as { meal_linked?: boolean } | null)?.meal_linked);
  const payment = (
    e as unknown as {
      payment?: {
        paid_fen: number;
        refunded_fen: number;
        net_fen: number;
        bill_payment_id?: number;
        biz_name?: string;
        pay_no?: string;
        order_path?: string | null;
      } | null;
    } | null
  )?.payment;

  const remove = () => {
    setBusy(true);
    deleteEntry(id).then(
      () => {
        setConfirmDel(false);
        window.dispatchEvent(new Event('hys-ledger-entries-changed'));
        toast('已删除这笔账');
        navigate(BASE, { replace: true });
      },
      (err: Error) => {
        setBusy(false);
        toast(err.message, 'err');
      },
    );
  };

  const openSplit = (view: 'edit' | 'request' = 'edit') => {
    if (!e) return;
    if (linkedSplit) {
      navigate(`${BASE}/split/${linkedSplit.id}`, { state: { view } });
    } else {
      navigate(`${BASE}/split/entry-${e.id}`, { state: { entry: e, view } });
    }
  };

  const menuItems: GlassMenuItem[] = [];
  if (e) {
    menuItems.push({
      key: 'remind',
      label: '稍后提醒我',
      icon: <Bell size={16} />,
      onClick: () =>
        setBanner({
          id: Date.now(),
          title: '已设置提醒',
          subtitle: `${e.merchant || e.category_name} ¥${formatFenFixed(e.amount_fen)} · 明天 09:00`,
          badgeChar: (e.by || '我').slice(0, 1),
        }),
    });
    if (!income) {
      menuItems.push({
        key: 'split',
        label: linkedSplit ? '查看分账详情' : '发起 AA 分账',
        icon: <Users size={16} />,
        onClick: () => openSplit('edit'),
      });
    }
    if (!mealLinked && !payment) {
      menuItems.push({
        key: 'edit',
        label: '编辑这笔账',
        icon: <PencilLine size={16} />,
        onClick: () => navigate(`${BASE}/entry/${id}/edit`),
      });
      menuItems.push({
        key: 'delete',
        label: '删除这笔账',
        icon: <XCircle size={16} />,
        danger: true,
        dividerBefore: true,
        onClick: () => setConfirmDel(true),
      });
    }
  }

  return (
    <div className="r-page sb-page">
      <LedgerHeader
        title={linkedSplit ? '分账账单' : '账单详情'}
        leftIcon="close"
        right={menuItems.length ? <GlassMoreMenu items={menuItems} /> : undefined}
      />

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !e ? (
        <EntrySkeleton />
      ) : (
        <div className="r-scroll sb-scroll">
          <div className="sb-req-wrap">
            <div className="sb-req-hero">
              <div className="sb-req-av-box">
                <AvatarCircle
                  name={cat?.name ?? '账目'}
                  emoji={cat?.emoji ?? iconOf(cat?.category ?? 'other')}
                  toneIdx={income ? 5 : 0}
                  size={74}
                />
                <span className={`sb-req-badge${income ? ' is-in' : ''}`} aria-hidden="true">
                  <ReceiptText size={14} strokeWidth={2.3} />
                </span>
              </div>
              <p className="sb-req-by">
                {e.by || '家人'} · {income ? '收入记录' : '支出记录'}
              </p>
              <div className={`sb-req-amount${income ? ' is-in' : ''}`}>
                <i>{income ? '+¥' : '¥'}</i>
                <b>{formatFenFixed(netFen)}</b>
              </div>
              <p className="sb-req-sub">{e.merchant || cat?.name || '账目'}</p>
              <p className="sb-req-orange">
                {linkedSplit
                  ? `${linkedSplit.memberIds.length}人${modeLabel(linkedSplit.mode)} · ${dayText(e.spent_on)}`
                  : `${cat?.name ?? '其他'} · ${dayText(e.spent_on)}`}
              </p>
            </div>

            <section className="sb-card sb-kv-card">
              <div className="sb-kv-row">
                <span>账单总额</span>
                <b>¥{formatFenFixed(netFen)}</b>
              </div>
              <div className="sb-kv-row">
                <span>收支分类</span>
                <b>
                  {income ? '收入' : '支出'} · {cat?.name ?? '其他'}
                </b>
              </div>
              <div className="sb-kv-row">
                <span>消费日期</span>
                <b>{dayText(e.spent_on)}</b>
              </div>
              <div className="sb-kv-row">
                <span>备注</span>
                <b>{e.note || '未填写'}</b>
              </div>
              <div className="sb-kv-div" />
              <div className="sb-kv-row">
                <span>记账方式</span>
                <b>{e.source_name}</b>
              </div>
              {payment && (
                <>
                  {payment.biz_name && (
                    <div className="sb-kv-row">
                      <span>消费来源</span>
                      <b>{payment.biz_name}</b>
                    </div>
                  )}
                  <div className="sb-kv-row">
                    <span>原付款 / 退款</span>
                    <b>
                      ¥{yuan(payment.paid_fen)} / ¥{yuan(payment.refunded_fen)}
                    </b>
                  </div>
                </>
              )}
              <div className="sb-kv-paid">
                <div className="sb-mini-stack">
                  {people.slice(0, 2).map((p) => (
                    <AvatarCircle key={p.id} name={p.name} toneIdx={p.toneIdx} size={26} className="sb-mini-ring" />
                  ))}
                </div>
                <span>
                  {linkedSplit
                    ? `${linkedSplit.memberIds.length} 位成员参与分账`
                    : `${e.by || '家人'}记入 · 同户共享账本可见`}
                </span>
              </div>
            </section>

            {mealLinked ? (
              <p className="sb-linked-tip">这笔账已关联家庭规划本餐采购，暂不支持单独修改或删除。</p>
            ) : payment ? (
              <div className="sb-detail-btns">
                {payment.bill_payment_id && (
                  <Link className="r-btn primary block" to={`/s/bills/receipts/${payment.bill_payment_id}`}>
                    查看原缴费记录
                  </Link>
                )}
                {payment.order_path && (
                  <Link className="r-btn primary block" to={payment.order_path}>
                    查看原订单
                  </Link>
                )}
              </div>
            ) : (
              <div className="sb-detail-btns">
                {!income && (
                  <Button kind="ghost" block onClick={() => openSplit('edit')}>
                    <Users size={18} />
                    {linkedSplit ? '查看 / 编辑 AA 分账' : '和家人 AA 分账'}
                  </Button>
                )}
                <Button block onClick={() => navigate(`${BASE}/entry/${id}/edit`)}>
                  <PencilLine size={18} />
                  编辑这笔账
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {confirmDel && (
        <LedgerSheet
          title="删掉这一笔账？"
          subtitle="删除后同户的家人也将无法查看"
          onClose={() => setConfirmDel(false)}
          busy={busy}
        >
          <div className="sb-sheet-actions">
            <Button kind="ghost" type="button" disabled={busy} onClick={() => setConfirmDel(false)}>
              取消
            </Button>
            <Button kind="danger" type="button" loading={busy} onClick={remove}>
              确认删除
            </Button>
          </div>
        </LedgerSheet>
      )}

      <TopBannerToast
        banner={banner}
        onUndo={() => {
          setBanner(null);
          toast('已撤销提醒');
        }}
        onDismiss={() => setBanner(null)}
      />
    </div>
  );
}
