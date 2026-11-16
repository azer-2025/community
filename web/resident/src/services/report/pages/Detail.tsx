import { ChevronDown, Stethoscope, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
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
        <DetailSkeleton />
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
            <Emoji e="🚨" size={24} />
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
          <Emoji e="⚠️" size={17} className="rp-note-ic" />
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

/** 报告详情骨架：头卡（AI 标签、类型·日期、大标题、医院、三格计数）、「总的来说」卡、要复查两张卡、「全部指标」列表 5 行（名称+参考范围 / 结果+标签 / 箭头） */
function DetailSkeleton() {
  return (
    <Skeleton className="r-scroll rp-scroll">
      <section className="rp-head">
        <div className="rp-head-top">
          <Sk w={64} h={22} />
          <Sk w={120} h={13} />
        </div>
        <Sk w="58%" h={30} r={8} style={{ margin: '13px 0 4px' }} />
        <Sk w="42%" h={15} style={{ marginTop: 9 }} />
        <div className="rp-count">
          {[0, 1, 2].map((i) => (
            <span key={i} className="rp-sk-count">
              <Sk w={24} h={20} r={6} />
              <Sk w={52} h={13} />
            </span>
          ))}
        </div>
      </section>
      <div className="r-card rp-summary">
        <h3>总的来说</h3>
        <SkText widths={['100%', '96%', '100%', '98%', '52%']} size={16} gap={13} style={{ marginTop: 12 }} />
      </div>
      <h3 className="r-sec-title">要复查、要看医生的</h3>
      <ul className="rp-rechecks">
        {['34%', '28%'].map((w) => (
          <li key={w} className="r-card">
            <div className="rp-recheck-top">
              <Sk w={w} h={17} />
              <Sk w={56} h={22} />
            </div>
            <SkText widths={['100%', '62%']} size={14} gap={10} style={{ marginTop: 12 }} />
          </li>
        ))}
      </ul>
      <div className="rp-items-head">
        <h3 className="r-sec-title">全部指标</h3>
        <Sk w={72} h={32} r={16} style={{ marginTop: 16 }} />
      </div>
      <ul className="rp-items">
        {['36%', '48%', '30%', '42%', '38%'].map((w, i) => (
          <li key={w} className="rp-item">
            <div className="rp-item-head">
              <div className="rp-item-name">
                <Sk w={w} h={17} style={{ margin: '2px 0' }} />
                <Sk w="50%" h={13} style={{ marginTop: 6 }} />
              </div>
              <div className="rp-item-val">
                <Sk w={i % 2 ? 72 : 92} h={17} style={{ margin: '2px 0' }} />
                <Sk w={40} h={22} />
              </div>
              <Sk w={16} h={16} r={4} />
            </div>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
