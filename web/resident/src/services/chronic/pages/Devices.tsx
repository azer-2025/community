import { Unlink } from 'lucide-react';
import { useState } from 'react';
import { AppleChipGroup, Button, Emoji, Empty, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { bindDevice, getDevices, getRules, timeText, unbindDevice } from '../api';
import { usePatient } from '../patient';

export default function Devices() {
  const { id } = usePatient();
  const toast = useToast();
  const [rows, reload, error] = useLoad(() => getDevices(id), [id]);
  const [rules] = useLoad(getRules, []);
  const [kind, setKind] = useState('bp');
  const [sn, setSn] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const bind = () => {
    setBusy(true);
    bindDevice({ resident_id: id, kind, sn, name }).then(
      () => {
        setBusy(false);
        setSn('');
        setName('');
        toast('绑好了');
        reload();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const unbind = (did: number) => {
    if (!window.confirm('解绑这台设备？以后它测的数不再自动记上。')) return;
    unbindDevice(did).then(
      () => {
        toast('解绑了');
        reload();
      },
      (e: Error) => toast(e.message, 'err'),
    );
  };

  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="我的设备" />
      <div className="r-scroll cr-scroll">
        <p className="cr-tip">绑定后，设备测的数会自动记上（需要设备厂商接入，目前支持的型号以社区通知为准）。</p>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rows ? (
          <DevicesSkeleton />
        ) : rows.length === 0 ? (
          <Empty>
            <Emoji e="📱" size={34} />
            <p>还没绑定设备</p>
          </Empty>
        ) : (
          <ul className="cr-list">
            {rows.map((d) => (
              <li key={d.id}>
                <div className="cr-list-tx">
                  <b>{d.name}</b>
                  <small>
                    {d.kind_name} · {d.sn}
                    {d.last_seen_at ? ` · 最近上报 ${timeText(d.last_seen_at)}` : ' · 还没上报过'}
                  </small>
                </div>
                <button type="button" className="cr-del" aria-label="解绑" onClick={() => unbind(d.id)}>
                  <Unlink size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <h3 className="r-sec-title">绑定新设备</h3>
        <section className="r-card cr-form">
          <div className="cr-field">
            <span>设备</span>
            <AppleChipGroup
              options={Object.entries(rules?.device_kinds ?? { bp: '血压计', glucose: '血糖仪' }).map(([k, label]) => ({
                value: k,
                label,
              }))}
              value={kind}
              onChange={setKind}
              ariaLabel="设备类型"
              variant="chips"
              layout="wrap"
            />
          </div>
          <label className="cr-field">
            <span>序列号</span>
            <input
              value={sn}
              maxLength={40}
              placeholder="设备背面或说明书上的 SN 码"
              onChange={(e) => setSn(e.target.value)}
            />
          </label>
          <label className="cr-field">
            <span>起个名字（可不填）</span>
            <input
              value={name}
              maxLength={40}
              placeholder="如：客厅的血压计"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button block disabled={!sn.trim()} loading={busy} onClick={bind}>
            绑定
          </Button>
        </section>
      </div>
    </div>
  );
}

/** 设备列表骨架：白底列表 1 行（一般一户一台）（设备名、类型·序列号·最近上报，右边解绑钮）；下面的绑定表单不依赖数据照常显示 */
function DevicesSkeleton() {
  return (
    <Skeleton>
      <ul className="cr-list">
        <li>
          <div className="cr-list-tx">
            <Sk w="36%" h={18} style={{ margin: '3px 0' }} />
            <Sk w="74%" h={13} style={{ marginTop: 7 }} />
          </div>
          <Sk w={20} h={20} r={6} style={{ margin: '0 4px' }} />
        </li>
      </ul>
    </Skeleton>
  );
}
