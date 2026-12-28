import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { clearAway, dayText, getElder, getHome, setAway, todayStr } from '../api';

const addDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00+08:00`);
  t.setDate(t.getDate() + n);
  return t.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
};

/** 外出暂停骨架：图标 + 三行说明 + 三个快捷天数胶囊 + 表单卡（三个带标题的输入框）+ 底部大按钮 */
function AwaySkeleton() {
  return (
    <Skeleton>
      <div className="eg-away-h">
        <Sk w={56} h={56} r={18} />
        <SkText widths={['96%', '92%', '58%']} size={15} gap={9} style={{ flex: 1, paddingTop: 4 }} />
      </div>
      <div className="eg-chips">
        {[104, 64, 78].map((w) => (
          <Sk key={w} w={w} h={38} />
        ))}
      </div>
      <div className="r-card eg-form">
        {[60, 64, 200].map((w) => (
          <div key={w} className="eg-sk-field">
            <Sk w={w} h={15} />
            <Sk w="100%" h={44} r={12} />
          </div>
        ))}
      </div>
      <div className="eg-pad">
        <Sk w="100%" h={50} r={14} />
      </div>
    </Skeleton>
  );
}

/** 外出暂停报平安：老人本人或授权家属设起止日期，这几天不提醒、不告警。 */
export default function Away() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const toast = useToast();
  const [e, reload, error] = useLoad(() => getElder(id), [id]);
  const [home] = useLoad(getHome, []);
  const today = todayStr();
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDays(today, 2));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const max = home?.rules.away_max_days ?? 60;

  const done = (p: Promise<unknown>, msg: string) => {
    setBusy(true);
    p.then(
      () => {
        toast(msg);
        navigate(-1);
      },
      (err: Error) => {
        setBusy(false);
        toast(err.message, 'err');
      },
    );
  };
  const quick = [
    { label: '今天起 3 天', days: 3 },
    { label: '一周', days: 7 },
    { label: '半个月', days: 15 },
  ];
  return (
    <div className="r-page eg-page">
      <NavBar title="外出暂停" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !e ? (
          <AwaySkeleton />
        ) : (
          <>
            <div className="eg-away-h">
              <Emoji e="🧳" size={30} tile={56} color="#e5484d" />
              <p>
                {e.name}出门、住院的这几天，不提醒报平安，也不会通知家属。呼救、跌倒照常有效。一次最长 {max} 天。
              </p>
            </div>
            {e.away && (
              <div className="r-card eg-note">
                <b>
                  现在设的是 {dayText(e.away.from)}～{dayText(e.away.to)}
                </b>
                {e.away.note && <p>{e.away.note}</p>}
                <Button
                  kind="ghost"
                  block
                  loading={busy}
                  onClick={() => done(clearAway(id), '已取消暂停，明天起照常提醒')}
                >
                  提前回来了，取消暂停
                </Button>
              </div>
            )}
            <AppleChipGroup
              options={quick.map((q) => ({ value: String(q.days), label: q.label }))}
              value={String(quick.find((q) => start === today && end === addDays(today, q.days - 1))?.days ?? '')}
              onChange={(v) => {
                const days = Number(v);
                setStart(today);
                setEnd(addDays(today, days - 1));
              }}
              ariaLabel="快捷暂停天数"
              variant="chips"
              layout="wrap"
            />
            <div className="r-card eg-form">
              <label>
                <span>哪天出门</span>
                <input type="date" value={start} min={today} onChange={(ev) => setStart(ev.target.value)} />
              </label>
              <label>
                <span>哪天回来</span>
                <input type="date" value={end} min={start} onChange={(ev) => setEnd(ev.target.value)} />
              </label>
              <label>
                <span>去哪了（家人能看到，可不填）</span>
                <input
                  type="text"
                  value={note}
                  maxLength={60}
                  placeholder="比如：去女儿家住几天"
                  onChange={(ev) => setNote(ev.target.value)}
                />
              </label>
            </div>
            <div className="eg-pad">
              <Button
                block
                loading={busy}
                disabled={!start || !end}
                onClick={() => done(setAway(id, start, end, note), '设好了，这几天不提醒报平安')}
              >
                {e.away ? '改成这几天' : '暂停报平安'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
