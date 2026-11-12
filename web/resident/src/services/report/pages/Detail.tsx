import { ChevronDown, Siren, Stethoscope, Trash2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, Pill, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteReport, type Flag, getReport, type Item } from '../api';
import { usePatient } from '../patient';

const TONE: Record<Flag, 'red' | 'orange' | 'green' | 'gray'> = {
  high: 'red',
  low: 'orange',
  abnormal: 'red',
  normal: 'green',
};
const ARROW: Record<Flag, string> = { high: '↑', low: '↓', abnormal: '!', normal: '' };

/** 一项指标：名称、结果、参考范围，点开看大白话 */
function ItemRow({ item }: { item: Item }) {
  const [open, setOpen] = useState(item.flag !== 'normal');
  return (
    <li className={`rp-item${item.flag !== 'normal' ? ' bad' : ''}`}>
      <button type="button" className="rp-item-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <div className="rp-item-name">
          <b>{item.name}</b>
          <small>参考 {item.range || '—'}</small>
        </div>
        <div className="rp-item-val">
          <span>
            {item.value}
            {ARROW[item.flag]} <small>{item.unit}</small>
          </span>
          <Pill tone={TONE[item.flag]}>{item.flag_name}</Pill>
        </div>
        <ChevronDown size={16} className={`rp-item-chev${open ? ' on' : ''}`} />
      </button>
      {open && item.plain && <p className="rp-item-plain">{item.plain}</p>}
    </li>
  );
}

export default function Detail() {
  const { id: rid } = useParams();
  const { qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [r, reload, error] = useLoad(() => getReport(Number(rid)), [rid]);
  const [busy, setBusy] = useState(false);
  const [onlyBad, setOnlyBad] = useState(false);

  if (error) {
    return (
      <div className="r-page rp-page">
        <NavBar title="报告解读" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!r) {
    return (
      <div className="r-page rp-page">
        <NavBar title="报告解读" />
        <Loading />
      </div>
    );
  }

  const remove = () => {
    if (!window.confirm('删掉这份报告和解读？删了找不回来')) return;
    setBusy(true);
    deleteReport(r.id).then(
      () => {
        toast('删掉了');
        navigate(`${BASE}${qs}`, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const items = onlyBad ? r.items.filter((i) => i.flag !== 'normal') : r.items;

  return (
    <div className="r-page rp-page">
      <NavBar title={r.title} />
      <div className="r-scroll rp-scroll">
        <section className="rp-head">
          <div className="rp-head-top">
            <span className="rp-ai">{r.label}</span>
            <small>
              {r.kind_name}
              {r.report_date ? ` · ${dayText(r.report_date)}` : ''}
            </small>
          </div>
          <h2>{r.title}</h2>
          {r.hospital && <p className="rp-sub">{r.hospital}</p>}
          <div className="rp-count">
            <span>
              <b>{r.items.length}</b>项指标
            </span>
            <span className={r.abnormal ? 'bad' : ''}>
              <b>{r.abnormal}</b>项异常
            </span>
            <span>
              <b>{r.rechecks.length}</b>项要复查
            </span>
          </div>
        </section>

        {r.urgent && (
          <div className="rp-urgent" role="alert">
            <Siren size={22} />
            <div>
              <b>有明显异常，建议尽快到医院就诊</b>
              <small>带上这份报告；如果有胸痛、呼吸困难、意识不清，立刻打 120</small>
            </div>
          </div>
        )}

        {r.summary && (
          <div className="r-card rp-summary">
            <h3>总的来说</h3>
            <p>{r.summary}</p>
          </div>
        )}

        {r.rechecks.length > 0 && (
          <>
            <h3 className="r-sec-title">要复查、要看医生的</h3>
            <ul className="rp-rechecks">
              {r.rechecks.map((c) => (
                <li key={c.item} className="r-card">
                  <div className="rp-recheck-top">
                    <b>{c.item}</b>
                    <Pill tone="blue">{c.department}</Pill>
                  </div>
                  <p>{c.why}</p>
                </li>
              ))}
            </ul>
            <Link className="r-btn ghost block rp-ask" to="/s/health/">
              <Stethoscope size={18} />
              不放心？问问 AI 医生
            </Link>
          </>
        )}

        <div className="rp-items-head">
          <h3 className="r-sec-title">全部指标</h3>
          <button type="button" className={`rp-filter${onlyBad ? ' on' : ''}`} onClick={() => setOnlyBad((v) => !v)}>
            只看异常
          </button>
        </div>
        {items.length === 0 ? (
          <p className="rp-tip">这份报告的指标都在正常范围里。</p>
        ) : (
          <ul className="rp-items">
            {items.map((i) => (
              <ItemRow key={`${i.name}-${i.value}`} item={i} />
            ))}
          </ul>
        )}

        <p className="rp-note">
          <TriangleAlert size={16} />
          {r.disclaimer}
        </p>
        {r.can_delete && (
          <div className="rp-del">
            <Button kind="ghost" loading={busy} onClick={remove}>
              <Trash2 size={16} />
              删除这份报告
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
