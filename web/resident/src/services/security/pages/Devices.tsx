import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { ago, bindDevice, type DeviceKind, getDevices, getMeta, unbindDevice } from '../api';
import { DeviceIcon } from '../look';

const KINDS: DeviceKind[] = ['camera', 'gas', 'smoke', 'door'];
const PLACE: Record<DeviceKind, string> = { camera: '门口', gas: '厨房', smoke: '客厅', door: '入户门' };

/** 绑定表单（A3-61）：输入设备背面的编号、选类型、写装在哪 */
function BindForm({
  names,
  onDone,
  onCancel,
}: {
  names: Record<DeviceKind, string>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const toast = useToast();
  const [kind, setKind] = useState<DeviceKind>('camera');
  const [no, setNo] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = () => {
    setBusy(true);
    setErr('');
    bindDevice({ no: no.trim(), kind, name: name.trim() || PLACE[kind] }).then(
      (d) => {
        setBusy(false);
        toast(`绑好了：${d.name}的${d.kind_name}`);
        onDone();
      },
      (e: Error) => {
        setBusy(false);
        setErr(e.message);
      },
    );
  };
  return (
    <section className="r-card sc-form sc-in">
      <b className="sc-form-t">绑定设备</b>
      <fieldset className="sc-kinds" aria-label="设备类型">
        {KINDS.map((k) => (
          <button key={k} aria-pressed={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
            <DeviceIcon kind={k} size={36} />
            <span>{names[k]}</span>
          </button>
        ))}
      </fieldset>
      <label className="sc-field">
        <span>设备编号</span>
        <input
          value={no}
          onChange={(e) => setNo(e.target.value)}
          placeholder="在设备背面或包装盒上，如 HYS-CAM-0012"
          maxLength={40}
          autoCapitalize="characters"
        />
      </label>
      <label className="sc-field">
        <span>装在哪</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={PLACE[kind]} maxLength={20} />
      </label>
      {err && (
        <p className="sc-err" role="alert">
          {err}
        </p>
      )}
      <div className="sc-form-btns">
        <Button kind="ghost" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button loading={busy} disabled={no.trim().length < 4} onClick={submit}>
          绑定
        </Button>
      </div>
    </section>
  );
}

/** 设备列表与绑定（A3-61）：同户成员都能看到、都能绑和解绑；解绑后以前的事件还在。 */
export default function Devices() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const adding = params.get('add') === '1';
  const [list, reload, error] = useLoad(getDevices, []);
  const [meta] = useLoad(getMeta, []);
  const [removing, setRemoving] = useState(0);

  const remove = (id: number, label: string) => {
    if (!window.confirm(`解绑「${label}」？解绑后它报的事件不再推给你家，以前的事件还在。`)) return;
    setRemoving(id);
    unbindDevice(id).then(
      () => {
        setRemoving(0);
        toast('已解绑');
        reload();
      },
      (e: Error) => {
        setRemoving(0);
        toast(e.message, 'err');
      },
    );
  };

  const full = !!(meta && list && list.length >= meta.devices_max);
  return (
    <div className="r-page sc">
      <NavBar
        title="我的设备"
        right={
          !adding && !full ? (
            <button
              className="sc-navbtn"
              onClick={() => setParams({ add: '1' }, { replace: true })}
              aria-label="绑定设备"
            >
              <Plus size={22} />
            </button>
          ) : null
        }
      />
      <div className="r-scroll sc-scroll">
        {adding && meta && (
          <BindForm
            names={meta.device_types}
            onCancel={() => setParams({}, { replace: true })}
            onDone={() => {
              setParams({}, { replace: true });
              reload();
            }}
          />
        )}
        {error && !list && <ErrorState message={error} onRetry={reload} />}
        {!list && !error && <DevicesSkeleton />}
        {list && !list.length && !adding && (
          <Empty>
            <p>还没有绑定设备</p>
            <Button onClick={() => setParams({ add: '1' }, { replace: true })}>绑定设备</Button>
          </Empty>
        )}
        {list && list.length > 0 && (
          <ul className="r-card sc-devlist sc-in">
            {list.map((d) => (
              <li key={d.id}>
                <DeviceIcon kind={d.kind} size={44} />
                <span className="sc-ev-t">
                  <b>{d.name || d.kind_name}</b>
                  <small>
                    {d.kind_name} · {d.no}
                  </small>
                  <small>{d.last_seen ? `最近一次报事件 ${ago(d.last_seen)}` : '还没报过事件'}</small>
                </span>
                <button
                  className="sc-del"
                  onClick={() => remove(d.id, d.name || d.kind_name)}
                  disabled={removing === d.id}
                  aria-label={`解绑${d.name}`}
                >
                  <Trash2 size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {full && <p className="sc-tip">一户最多绑 {meta?.devices_max} 个设备，先解绑不用的再加。</p>}
        <p className="sc-tip">
          设备由厂商平台把识别出的事件和截图推过来，不接视频流。一个设备只能绑在一户，别家绑过的要对方先解绑。
        </p>
      </div>
    </div>
  );
}

/** 设备列表：白卡里一行一个设备（图标、名字、类型和编号、最近报事件），右边解绑 */
function DevicesSkeleton() {
  return (
    <Skeleton>
      <ul className="r-card sc-devlist">
        {['26%', '30%', '22%', '34%'].map((w) => (
          <li key={w}>
            <Sk w={44} h={44} r={12} />
            <span className="sc-ev-t">
              <Sk w={w} h={17} r={6} style={{ margin: '2px 0' }} />
              <Sk w="66%" h={12} style={{ marginTop: 3 }} />
              <Sk w="48%" h={12} style={{ marginTop: 5 }} />
            </span>
            <Sk w={18} h={18} r={4} style={{ margin: '0 13px' }} />
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}
