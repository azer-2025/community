import { BellOff, BellRing, CircleCheck, ImageOff, Phone, Sparkles, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { describeEvent, getEvent, markEvent, type SecEvent } from '../api';
import { DeviceIcon, LEVEL_TONE } from '../look';

const full = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

/** 紧急的燃气、烟感：先给安全提示 */
function Safety({ e }: { e: SecEvent }) {
  if (e.level !== 'danger' || !['gas_leak', 'smoke'].includes(e.kind)) return null;
  return (
    <section className="r-card sc-safety">
      <b>{e.kind === 'gas_leak' ? '燃气报警，先这样做' : '烟感报警，先这样做'}</b>
      <ol>
        {e.kind === 'gas_leak' ? (
          <>
            <li>关掉燃气总阀，打开门窗通风</li>
            <li>不要开关电灯、电器，不要打电话在屋里</li>
            <li>人先离开，到楼外再联系物业或拨 119</li>
          </>
        ) : (
          <>
            <li>看看是不是做饭油烟；有明火马上离开</li>
            <li>用湿毛巾捂住口鼻，弯腰走楼梯，不坐电梯</li>
            <li>到安全的地方拨 119</li>
          </>
        )}
      </ol>
      <a className="r-btn danger block" href="tel:119">
        <Phone size={18} /> 拨打 119
      </a>
    </section>
  );
}

/** 事件详情：截图、时间、设备、推给了谁、物业工单；同户成员标「已处理」或「误报」；点了才让 AI 看一眼截图。 */
export default function EventDetail() {
  const { id = '' } = useParams();
  const toast = useToast();
  const [loaded, reload, error] = useLoad(() => getEvent(id), [id]);
  const [fresh, setFresh] = useState<SecEvent | null>(null);
  const [busy, setBusy] = useState('');
  const e = fresh && String(fresh.id) === id ? fresh : loaded;

  const run = (key: string, p: Promise<SecEvent>, done?: string) => {
    setBusy(key);
    p.then(
      (n) => {
        setBusy('');
        setFresh(n);
        if (done) toast(done);
      },
      (err: Error) => {
        setBusy('');
        toast(err.message, 'err');
      },
    );
  };

  if (error && !e) {
    return (
      <div className="r-page sc">
        <NavBar title="事件详情" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!e) {
    return (
      <div className="r-page sc">
        <NavBar title="事件详情" />
        <DetailSkeleton />
      </div>
    );
  }

  return (
    <div className="r-page sc">
      <NavBar title="事件详情" />
      <div className="r-scroll sc-scroll">
        <figure className={`sc-shot sc-in${e.snapshot ? '' : ' none'}`}>
          {e.snapshot ? (
            <img src={e.snapshot} alt={`${e.kind_name}的截图`} />
          ) : (
            <figcaption>
              <ImageOff size={28} strokeWidth={1.6} />
              {e.snapshot_purged ? '截图已过 30 天保存期，删掉了' : '这条事件没有截图'}
            </figcaption>
          )}
          {e.simulated && <span className="sc-sim-tag">模拟事件</span>}
        </figure>

        <section className="r-card sc-head sc-in">
          <DeviceIcon kind={e.device.kind} size={46} />
          <span className="sc-ev-t">
            <b>
              {e.kind_name}
              <Pill tone={LEVEL_TONE[e.level]}>{e.level_name}</Pill>
            </b>
            <small>
              {e.device.name || e.device.kind_name}的{e.device.kind_name} · {full(e.at)}
            </small>
          </span>
        </section>

        <Safety e={e} />

        <dl className="r-card sc-facts sc-in">
          {e.detail && (
            <div>
              <dt>设备说明</dt>
              <dd>{e.detail}</dd>
            </div>
          )}
          <div>
            <dt>{e.notified ? <BellRing size={14} /> : <BellOff size={14} />} 推送</dt>
            <dd>{e.notified ? `推给了家里 ${e.notified} 人` : '撤防中，只记录没推送'}</dd>
          </div>
          {e.ticket && (
            <div>
              <dt>
                <Wrench size={14} /> 物业
              </dt>
              <dd>
                已建特急工单 {e.ticket.no} · {e.ticket.status_name}
              </dd>
            </div>
          )}
          <div>
            <dt>设备编号</dt>
            <dd className="sc-mono">{e.device.no}</dd>
          </div>
          <div>
            <dt>处理</dt>
            <dd>
              {e.status === 'new'
                ? '还没人处理'
                : `${e.handled_by}标了「${e.status_name}」 · ${full(e.handled_at ?? e.at)}`}
            </dd>
          </div>
        </dl>

        {e.has_snapshot && (
          <section className="r-card sc-ai sc-in">
            {e.ai_note ? (
              <>
                <b>
                  <Sparkles size={16} /> AI 看图说明
                </b>
                <p>{e.ai_note}</p>
                <small>由 AI 看截图生成，仅供参考，以你实际看到的为准</small>
              </>
            ) : (
              <Button kind="ghost" block loading={busy === 'ai'} onClick={() => run('ai', describeEvent(e.id))}>
                <Sparkles size={18} /> 让 AI 看看截图里有什么
              </Button>
            )}
          </section>
        )}

        {e.status === 'new' ? (
          <div className="sc-acts">
            <Button
              kind="ghost"
              loading={busy === 'false_alarm'}
              disabled={!!busy}
              onClick={() => run('false_alarm', markEvent(e.id, 'false_alarm'), '已标成误报')}
            >
              误报
            </Button>
            <Button
              loading={busy === 'handled'}
              disabled={!!busy}
              onClick={() => run('handled', markEvent(e.id, 'handled'), '已标成已处理')}
            >
              <CircleCheck size={18} /> 已处理
            </Button>
          </div>
        ) : null}
        {e.ticket && e.status === 'false_alarm' && (
          <p className="sc-tip">标了误报，物业工单不会自动撤销，物业上门核实后结单。</p>
        )}
      </div>
    </div>
  );
}

/** 事件详情：16:9 截图、事件头（设备图标、事件名+标签、设备和时间）、三行信息（推送、设备编号、处理，左名右值）、误报/已处理 */
function DetailSkeleton() {
  return (
    <Skeleton className="r-scroll sc-scroll">
      <Sk w="auto" r={16} className="sc-sk-shot" />
      <section className="r-card sc-head">
        <Sk w={46} h={46} r={12} />
        <span className="sc-ev-t">
          <Sk w="40%" h={17} r={6} style={{ margin: '2px 0' }} />
          <Sk w="72%" h={12} style={{ marginTop: 4 }} />
        </span>
      </section>
      <dl className="r-card sc-facts">
        {[
          [48, '34%'],
          [60, '40%'],
          [32, '26%'],
        ].map(([l, r]) => (
          <div key={l + String(r)} className="sc-sk-fact">
            <Sk w={l} h={15} r={5} />
            <Sk w={r} h={15} r={5} />
          </div>
        ))}
      </dl>
      <div className="sc-acts">
        <Sk h={44} r={12} />
        <Sk h={44} r={12} />
      </div>
    </Skeleton>
  );
}
