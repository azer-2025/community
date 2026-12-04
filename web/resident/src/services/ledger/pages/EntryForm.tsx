import { Fragment, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  DateField,
  Emoji,
  ErrorState,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import {
  addEntry,
  BASE,
  type Entry,
  type EntryIn,
  getEntry,
  getMeta,
  type Kind,
  type Meta,
  type Receipt,
  today,
  updateEntry,
} from '../api';

interface Draft {
  kind: Kind;
  amount: string;
  spent_on: string;
  merchant: string;
  note: string;
}

const EMPTY: Draft = { kind: 'expense', amount: '', spent_on: today(), merchant: '', note: '' };

function fromEntry(e: Entry): Draft {
  return {
    kind: e.kind,
    amount: String(e.amount_fen / 100),
    spent_on: e.spent_on,
    merchant: e.merchant,
    note: e.note,
  };
}

function fromReceipt(r: Receipt): Draft {
  const x = r.result;
  return {
    ...EMPTY,
    amount: x.amount_fen === null ? '' : String(x.amount_fen / 100),
    spent_on: x.spent_on ?? today(),
    merchant: x.merchant || x.items[0] || '',
    note: x.items.slice(0, 4).join('、').slice(0, 60),
  };
}

/** 表单数据等加载：收支切换、金额、日期、事项和备注，底部按钮 */
function FormSkeleton({ edit }: { edit: boolean }) {
  return (
    <>
      <Skeleton className="r-scroll lg-scroll">
        <Sk h={44} r={12} className="lg-sk-seg" />
        <div className="r-card">
          <span className="lg-label">金额（元）</span>
          <div className="lg-amount">
            <Sk w={150} h={34} r={9} style={{ margin: '4px 0' }} />
          </div>
          {['日期', '事项', '备注（选填）'].map((k) => (
            <Fragment key={k}>
              <span className="lg-label">{k}</span>
              <Sk w="100%" h={44} r={12} />
            </Fragment>
          ))}
        </div>
      </Skeleton>
      <div className="lg-actions">
        <Button block disabled>
          {edit ? '保存' : '记一笔'}
        </Button>
      </div>
    </>
  );
}

/** 记一笔 / 改一笔；拍小票认完也到这里，识别结果预填好，居民核对后才入账。 */
export default function EntryForm() {
  const { id } = useParams();
  const receipt = (useLocation().state as { receipt?: Receipt } | null)?.receipt;
  const [meta, reloadMeta, metaErr] = useLoad(getMeta);
  const [old, reloadOld, oldErr] = useLoad(() => (id ? getEntry(id) : Promise.resolve(null)), [id]);
  const title = id ? '改一笔' : receipt ? '核对小票' : '记一笔';
  const error = metaErr || oldErr;
  if (old?.payment) return <Navigate to={`${BASE}/entry/${id}`} replace />;
  return (
    <div className="r-page lg-page">
      <NavBar title={title} />
      {error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            reloadMeta();
            reloadOld();
          }}
        />
      ) : !meta || old === undefined ? (
        <FormSkeleton edit={!!id} />
      ) : (
        <Form
          meta={meta}
          id={id}
          receipt={receipt}
          initial={old ? fromEntry(old) : receipt ? fromReceipt(receipt) : EMPTY}
        />
      )}
    </div>
  );
}

function Form({ meta, id, receipt, initial }: { meta: Meta; id?: string; receipt?: Receipt; initial: Draft }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const fen = Math.round(Number(d.amount) * 100);
  const validAmount =
    /^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(d.amount) && fen > 0 && fen <= meta.limits.amount_max_fen;
  const ready = validAmount && Boolean(d.spent_on && d.merchant.trim());
  const save = async () => {
    const body: EntryIn = {
      kind: d.kind,
      amount_fen: fen,
      spent_on: d.spent_on,
      merchant: d.merchant.trim(),
      note: d.note,
      receipt_id: receipt?.id,
    };
    setBusy(true);
    try {
      if (id) await updateEntry(id, body);
      else await addEntry(body);
      toast(id ? '改好了' : '记好了');
      if (id) navigate(-1);
      else navigate(`${BASE}?m=${d.spent_on.slice(0, 7)}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll lg-scroll">
        {receipt && (
          <div className="lg-ai">
            <Emoji e="🧾" size={19} />
            <span>
              <Pill tone="blue">{receipt.label}</Pill>{' '}
              {receipt.result.readable ? receipt.tip : '这张没认清楚，请照小票填一下'}
              {receipt.result.amount_fen === null && receipt.result.readable && '；金额没认出来，请自己填'}
            </span>
          </div>
        )}
        <div className="lg-seg">
          {(Object.keys(meta.kinds) as Kind[]).map((k) => (
            <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => set({ kind: k })}>
              {meta.kinds[k]}
            </button>
          ))}
        </div>
        <div className="r-card">
          <label className="lg-label" htmlFor="lg-amount">
            金额（元）
          </label>
          <div className="lg-amount">
            <span>¥</span>
            <input
              id="lg-amount"
              inputMode="decimal"
              placeholder="0.00"
              value={d.amount}
              onChange={(e) => set({ amount: e.target.value.replace(/[^\d.]/g, '') })}
            />
          </div>
          <span className="lg-label">日期</span>
          <DateField ariaLabel="记账日期" max={today()} value={d.spent_on} onChange={(spent_on) => set({ spent_on })} />
          <label className="lg-label" htmlFor="lg-merchant">
            事项
          </label>
          <input
            id="lg-merchant"
            className="lg-input"
            maxLength={meta.limits.merchant}
            placeholder={d.kind === 'expense' ? '如：周末买水果' : '如：兼职收入'}
            value={d.merchant}
            onChange={(e) => set({ merchant: e.target.value })}
          />
          <label className="lg-label" htmlFor="lg-note">
            备注（选填）
          </label>
          <input
            id="lg-note"
            className="lg-input"
            maxLength={meta.limits.note}
            placeholder="买了什么、给谁买的"
            value={d.note}
            onChange={(e) => set({ note: e.target.value })}
          />
        </div>
      </div>
      <div className="lg-actions">
        <Button block disabled={!ready} loading={busy} onClick={save}>
          {id ? '保存' : '记一笔'}
        </Button>
      </div>
    </>
  );
}
