import { ScanLine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { HouseMatch, Parcel, ParcelDay, ParcelMeta } from '../../api/parcels';
import {
  Badge,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Pager,
  Presence,
  type Tone,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import { fmtClock } from '../../format';
import { canScan, startScan } from './scanner';
import './station.css';

const PAGE_SIZE = 20;
const TONE: Record<Parcel['status'], Tone> = { waiting: 'blue', picked: 'gray', returned: 'orange', exception: 'red' };

/** 扫码枪、手输的运单号统一成一个样子（和后端 services/parcels.normalize_tracking 一致） */
const normalize = (v: string) => v.replace(/[\s-]/g, '').toUpperCase();

function guessCarrier(meta: ParcelMeta, no: string): string {
  const prefix = Object.keys(meta.carrier_prefix)
    .sort((a, b) => b.length - a.length)
    .find((p) => no.startsWith(p));
  return prefix ? meta.carrier_prefix[prefix] : '';
}

/** 驿站入库（B2-61）：驿站员扫运单、输手机尾号对上住户，抄驿站系统的取件码入库 */
import { Board } from '../../components/PropertyBoard';
export default function Station() {
  const [meta, , metaError] = useLoad(() => api<ParcelMeta>('/api/parcels/meta'));
  // 入库成功后换一个 key 重建表单：清空内容和校验状态，光标回到运单号
  const [formKey, setFormKey] = useState(0);
  const [fresh, setFresh] = useState<number | null>(null);
  return (
    <div className="page">
      <PageHead title="驿站入库" sub="扫运单、输收件人手机尾号对上住户，再抄驿站系统贴的取件码" />
      <div className="st-layout">
        <div className="card st-form-card">
          {metaError ? (
            <Empty>入库页没有加载出来：{metaError}</Empty>
          ) : !meta ? (
            <Loading />
          ) : (
            <IntakeForm
              key={formKey}
              meta={meta}
              onDone={(p) => {
                setFresh(p.id);
                setFormKey((k) => k + 1);
              }}
            />
          )}
        </div>
        <TodayList fresh={fresh} />
      </div>
      <Board kind="board" />
    </div>
  );
}

function IntakeForm({ meta, onDone }: { meta: ParcelMeta; onDone: (p: Parcel) => void }) {
  const toast = useToast();
  const [tracking, setTracking] = useState('');
  const [picked, setPicked] = useState(''); // 驿站员自己点的快递公司；没点就用运单号认出来的
  const [tail, setTail] = useState('');
  const [houses, setHouses] = useState<HouseMatch[] | null>(null);
  const [matchError, setMatchError] = useState('');
  const [choice, setChoice] = useState<number | 'none' | null>(null);
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const tailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const no = normalize(tracking);
  const guessed = guessCarrier(meta, no);
  const carrier = picked || guessed;
  const digits = meta.phone_tail_digits;
  const tailDone = tail.length === digits;

  useEffect(() => {
    setHouses(null);
    setMatchError('');
    setChoice(null);
    if (!tailDone) return;
    let alive = true;
    api<{ houses: HouseMatch[] }>(`/api/parcels/match?tail=${tail}`).then(
      (r) => {
        if (!alive) return;
        setHouses(r.houses);
        // 只对上 1 户直接选上；没对上的照常入库、不关联住户；对上多户要驿站员看面单选
        setChoice(r.houses.length === 1 ? r.houses[0].house_id : r.houses.length === 0 ? 'none' : null);
      },
      (e: Error) => alive && setMatchError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [tail, tailDone]);

  const { min, max } = meta.tracking_no;
  const v = useValidation({
    tracking: !no
      ? '请扫运单或输入运单号'
      : !new RegExp(`^[A-Z0-9]{${min},${max}}$`).test(no) && `运单号要 ${min}～${max} 位字母或数字`,
    carrier: !carrier && '请选快递公司',
    tail: !tailDone && `请输入收件人手机后 ${digits} 位`,
    house: (matchError || (tailDone && !houses)) && '住户还没查出来',
    choice: houses && houses.length > 1 && choice === null && '请看面单上的地址选是哪一户',
    code: !code.trim() && '请填写取件码',
  });

  async function submit() {
    if (!v.check() || saving) return;
    setSaving(true);
    try {
      const p = await api<Parcel>('/api/parcels', {
        method: 'POST',
        json: {
          tracking_no: no,
          carrier,
          phone_tail: tail,
          pickup_code: code.trim(),
          house_id: typeof choice === 'number' ? choice : null,
          no_house: choice === 'none',
        },
      });
      toast(`已入库：取件码 ${p.pickup_code}${p.house ? `，${p.house}` : '，没关联住户'}`);
      onDone(p);
    } catch (e) {
      toast((e as Error).message, 'err');
      setSaving(false);
    }
  }

  return (
    <form
      className="st-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field label="运单号" required error={v.err('tracking')} hint="扫码枪扫完会自动跳到手机尾号">
        <div className="st-row">
          <input
            className="input st-big mono"
            value={tracking}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="扫运单条码或手输"
            onChange={(e) => setTracking(e.target.value)}
            onKeyDown={(e) => {
              // 扫码枪扫完会带一个回车：跳到下一项，不提交
              if (e.key === 'Enter') {
                e.preventDefault();
                tailRef.current?.focus();
              }
            }}
          />
          {canScan && (
            <button type="button" className="btn st-scan" onClick={() => setScanning(true)}>
              <ScanLine size={17} />
              扫码
            </button>
          )}
        </div>
      </Field>

      <div className="field">
        <span className="field-label">
          快递公司<em className="field-req">*</em>
        </span>
        <div className="chips">
          {meta.carriers.map((c) => (
            <button
              type="button"
              key={c}
              aria-pressed={c === carrier}
              className={`chip${c === carrier ? ' on' : ''}`}
              onClick={() => setPicked(c)}
            >
              {c}
            </button>
          ))}
        </div>
        {v.err('carrier') ? (
          <span className="field-error">{v.err('carrier')}</span>
        ) : (
          guessed && !picked && <span className="field-hint">按运单号开头认出是{guessed}，不对可以改</span>
        )}
      </div>

      <Field label="收件人手机尾号" required error={v.err('tail')}>
        <input
          ref={tailRef}
          className="input st-big mono st-tail"
          value={tail}
          inputMode="numeric"
          autoComplete="off"
          maxLength={digits}
          placeholder={`后 ${digits} 位`}
          onChange={(e) => {
            const t = e.target.value.replace(/\D/g, '').slice(0, digits);
            setTail(t);
            if (t.length === digits) codeRef.current?.focus();
          }}
        />
      </Field>

      <div className="field">
        <span className="field-label">住户</span>
        <HouseChoice
          tail={tail}
          ready={tailDone}
          houses={houses}
          error={matchError}
          choice={choice}
          onChoose={setChoice}
        />
        {(v.err('choice') || v.err('house')) && (
          <span className="field-error">{v.err('choice') || v.err('house')}</span>
        )}
      </div>

      <Field label="取件码" required error={v.err('code')} hint="照抄驿站系统贴在包裹上的码，不另编">
        <input
          ref={codeRef}
          className="input st-big mono"
          value={code}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={meta.pickup_code_max}
          placeholder="如 B3-0417"
          onChange={(e) => setCode(e.target.value)}
        />
      </Field>

      <button type="submit" className="btn primary block st-submit" disabled={saving}>
        {saving ? '正在入库…' : '入库'}
      </button>
      <p className="st-note">到件通知还没接上（第 3 周做），入库后先按驿站原来的办法通知居民。</p>

      <Presence>
        {scanning && (
          <ScanDialog
            onClose={() => setScanning(false)}
            onCode={(c) => {
              setScanning(false);
              setTracking(c);
              tailRef.current?.focus();
            }}
          />
        )}
      </Presence>
    </form>
  );
}

function HouseChoice({
  tail,
  ready,
  houses,
  error,
  choice,
  onChoose,
}: {
  tail: string;
  ready: boolean;
  houses: HouseMatch[] | null;
  error: string;
  choice: number | 'none' | null;
  onChoose: (c: number | 'none') => void;
}) {
  if (!ready) return <p className="st-house-tip">输满尾号自动查居民档案</p>;
  if (error) return <p className="st-house-tip red">没查出来：{error}</p>;
  if (!houses) return <p className="st-house-tip">正在查…</p>;
  if (houses.length === 0)
    return <p className="st-house-tip">居民档案里没有尾号 {tail} 的住户，照常入库，不关联住户</p>;
  return (
    <div className="st-houses">
      {houses.length > 1 && (
        <p className="st-house-tip">
          尾号 {tail} 对上 {houses.length} 户，看面单上的地址选一户
        </p>
      )}
      {houses.map((h) => (
        <button
          type="button"
          key={h.house_id}
          aria-pressed={choice === h.house_id}
          className={`st-house${choice === h.house_id ? ' on' : ''}`}
          onClick={() => onChoose(h.house_id)}
        >
          <i className="st-radio" />
          <strong>{h.house}</strong>
          <span className="muted">{h.residents.join('、')}</span>
        </button>
      ))}
      <button
        type="button"
        aria-pressed={choice === 'none'}
        className={`st-house none${choice === 'none' ? ' on' : ''}`}
        onClick={() => onChoose('none')}
      >
        <i className="st-radio" />
        <strong>{houses.length > 1 ? '都不是' : '不是这一户'}</strong>
        <span className="muted">照常入库，不关联住户</span>
      </button>
    </div>
  );
}

function ScanDialog({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  // 父组件每次重画都会传新的 onCode；放进 ref，免得摄像头跟着重开
  const found = useRef(onCode);
  found.current = onCode;
  useEffect(() => {
    let stop: (() => void) | undefined;
    let alive = true;
    if (video.current)
      startScan(
        video.current,
        (c) => found.current(c),
        (e) => setError(e.message),
      ).then(
        (s) => {
          // 弹窗在摄像头打开前就关了：立刻关掉摄像头
          if (alive) stop = s;
          else s();
        },
        (e: Error) => setError(e.name === 'NotAllowedError' ? '没有摄像头权限，请在浏览器设置里允许' : e.message),
      );
    return () => {
      alive = false;
      stop?.();
    };
  }, []);
  return (
    <Modal title="扫运单条码" onClose={onClose} width={420}>
      {error ? (
        <Empty>摄像头没打开：{error}。可以改用扫码枪或手输。</Empty>
      ) : (
        <div className="st-cam">
          <video ref={video} muted playsInline />
          <i className="st-cam-line" />
        </div>
      )}
      <p className="st-note">把运单上的条码放进框里，认出来会自动关掉</p>
    </Modal>
  );
}

function TodayList({ fresh }: { fresh: number | null }) {
  const [page, setPage] = useState(1);
  const [data, , error] = useLoad(
    () => api<ParcelDay>(`/api/parcels?page=${page}&size=${PAGE_SIZE}`),
    [page, fresh],
    true,
  );
  return (
    <div className="card st-list-card">
      <div className="card-head">
        <h2>今天入库</h2>
        {data && (
          <span className="muted small">
            {data.total} 件 · 待取 {data.waiting}
          </span>
        )}
      </div>
      {error ? (
        <Empty>今天的入库记录没有加载出来：{error}</Empty>
      ) : !data ? (
        <Loading />
      ) : data.items.length === 0 ? (
        <Empty>今天还没有入库的包裹</Empty>
      ) : (
        <>
          <ul className="st-items">
            {data.items.map((p) => (
              <li key={p.id} className={`st-item${p.id === fresh ? ' fresh' : ''}`}>
                <span className="st-code mono">{p.pickup_code}</span>
                <div className="st-main">
                  <strong className={p.house ? '' : 'muted'}>{p.house || '没关联住户'}</strong>
                  <span className="muted">
                    尾号 {p.phone_tail} · {p.carrier} · 运单 …{p.tracking_no.slice(-4)}
                  </span>
                </div>
                <div className="st-side">
                  <Badge tone={TONE[p.status]} dot>
                    {p.status_name}
                  </Badge>
                  <span className="muted small">{fmtClock(p.in_at)}</span>
                </div>
              </li>
            ))}
          </ul>
          <Pager page={page} size={PAGE_SIZE} total={data.total} unit="件" onChange={setPage} />
        </>
      )}
    </div>
  );
}
