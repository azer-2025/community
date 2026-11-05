import { Plus, Search, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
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
import './houses.css';

const PAGE_SIZE = 30;

export default function Houses() {
  const toast = useToast();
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
  const fileRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ houses: number; residents: number; skipped: number; errors: string[] } | null>(
    null,
  );

  const upload = async (file: File) => {
    const body = new FormData();
    body.append('file', file);
    try {
      const r = await api<{ houses: number; residents: number; skipped: number; errors: string[] }>(
        '/api/houses/import',
        { method: 'POST', body },
      );
      setResult(r);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="page">
      <PageHead
        title="房屋与居民"
        sub="居民在居民端用手机号登录时，按这里的房屋表核对绑定"
        actions={
          <>
            <a
              className="btn"
              href={`data:text/csv;charset=utf-8,﻿${encodeURIComponent('楼栋,单元,房号,面积,姓名,手机号,关系\n1栋,1,0301,89.5,张三,13800000000,业主\n')}`}
              download="房屋居民导入模板.csv"
            >
              下载模板
            </a>
            <button className="btn primary" onClick={() => fileRef.current?.click()}>
              <Upload size={15} />
              导入物业表
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
                e.target.value = '';
              }}
            />
          </>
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
        {result && (
          <Modal
            title="导入结果"
            onClose={() => setResult(null)}
            width={480}
            footer={
              <button className="btn primary" onClick={() => setResult(null)}>
                好
              </button>
            }
          >
            <p>
              新增房屋 <b>{result.houses}</b> 户，新增居民 <b>{result.residents}</b> 人，已存在跳过{' '}
              <b>{result.skipped}</b> 人。
            </p>
            {result.errors.length > 0 && (
              <>
                <p className="red">以下 {result.errors.length} 行没有导入：</p>
                <ul className="err-list">
                  {result.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </>
            )}
          </Modal>
        )}
      </Presence>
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
