import { Plus, Search, Upload } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import type { House, HousePage } from '../../api/houses';
import {
  Badge,
  Empty,
  Field,
  isMobile,
  Loading,
  Modal,
  needText,
  PageHead,
  Pager,
  Presence,
  Stat,
  useLoad,
  useToast,
  useValidation,
} from '../../components';
import HouseImport from './HouseImport';
import './houses.css';

const PAGE_SIZE = 30;

export default function Houses() {
  const [building, setBuilding] = useState('');
  const [unit, setUnit] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, reload] = useLoad(
    () =>
      api<HousePage>(
        `/api/houses?${new URLSearchParams({ building, unit, q: query, page: String(page), size: String(PAGE_SIZE) })}`,
      ),
    [building, unit, query, page],
  );
  const [adding, setAdding] = useState<House | null>(null);
  // 导入页用 ?import=1 表示，刷新或后退都还在原处
  const [params, setParams] = useSearchParams();

  if (params.has('import')) return <HouseImport onBack={() => setParams({})} onImported={reload} />;

  return (
    <div className="page">
      <PageHead
        title="房屋与居民"
        sub="居民在居民端用手机号登录时，按这里的房屋表核对绑定"
        actions={
          <button className="btn primary" onClick={() => setParams({ import: '1' })}>
            <Upload size={15} />
            导入物业表
          </button>
        }
      />

      {data && (
        <div className="stats">
          <Stat label="房屋" value={data.total} unit="户" />
          <Stat label="登记居民" value={data.residents} unit="人" />
          <Stat label="已激活住户" value={data.activated} unit={`/ ${data.total}`} foot="至少一位居民已在居民端登录" />
        </div>
      )}

      <div className="toolbar">
        <select
          className="input sm"
          value={building}
          onChange={(e) => {
            setBuilding(e.target.value);
            setUnit('');
            setPage(1);
          }}
        >
          <option value="">全部楼栋</option>
          {data?.buildings.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        <select
          className="input sm"
          value={unit}
          onChange={(e) => {
            setUnit(e.target.value);
            setPage(1);
          }}
        >
          <option value="">全部单元</option>
          {data?.units.map((u) => (
            <option key={u} value={u}>
              {u} 单元
            </option>
          ))}
        </select>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            setPage(1);
          }}
        >
          <Search size={15} />
          <input placeholder="房号 / 姓名 / 手机号" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>

      <div className="card">
        {!data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>没有符合条件的房屋</Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>房屋</th>
                  <th className="r">面积</th>
                  <th>居民</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((h) => (
                  <tr key={h.id}>
                    <td className="nowrap">
                      <strong>{h.label}</strong>
                    </td>
                    <td className="r muted">{h.area} ㎡</td>
                    <td>
                      <div className="tags">
                        {h.residents.map((r) => (
                          <span
                            key={r.id}
                            className={`res${r.activated ? ' on' : ''}`}
                            title={r.activated ? '已激活' : '未激活'}
                          >
                            {r.name}
                            <small>
                              {r.relation} · {r.phone}
                            </small>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="r">
                      <button className="icon-btn" title="添加居民" onClick={() => setAdding(h)}>
                        <Plus size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={data.page} size={data.size} total={data.total} unit="户" onChange={setPage} />
          </>
        )}
      </div>
      <p className="foot-note">
        <Badge tone="green" dot>
          绿色
        </Badge>{' '}
        为已在居民端登录绑定的居民。
      </p>
      <Presence>
        {adding && (
          <AddResident
            house={adding}
            onClose={() => setAdding(null)}
            onDone={() => {
              setAdding(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function AddResident({ house, onClose, onDone }: { house: House; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  // 还没有登记居民的房屋，第一位默认是业主
  const [f, setF] = useState({ name: '', phone: '', relation: house.residents.length ? '家属' : '业主' });
  const v = useValidation({
    name: needText(f.name, '姓名'),
    phone: !isMobile(f.phone) && (f.phone ? '手机号要 11 位，1 开头' : '请填写手机号'),
  });
  const submit = async () => {
    if (!v.check()) return;
    try {
      await api('/api/houses/residents', { method: 'POST', json: { ...f, house_id: house.id } });
      toast('已添加');
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`添加居民 · ${house.label}`}
      onClose={onClose}
      width={440}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={submit}>
            添加
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="姓名" required error={v.err('name')}>
          <input
            className="input"
            value={f.name}
            maxLength={40}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            autoFocus
          />
        </Field>
        <Field label="关系" required>
          <select className="input" value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })}>
            {['业主', '家属', '租户'].map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="手机号" wide required error={v.err('phone')} hint="居民用这个手机号在居民端登录绑定房屋">
          <input
            className="input"
            inputMode="numeric"
            maxLength={11}
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '') })}
          />
        </Field>
      </div>
    </Modal>
  );
}
