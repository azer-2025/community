import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, NavBar } from '../../../components';
import { getOpcMeta, listStudios, type Studio } from '../opc-api';
import { Chips } from '../ui';
import { StudioCard } from './look';
import { OPC } from './Pane';

/** 全部主理人：按领域筛，完成需求多的在前（后端排好）。 */
export default function Studios() {
  const [fields, setFields] = useState<Record<string, string>>();
  const [field, setField] = useState('');
  const [list, setList] = useState<Studio[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    setList(undefined);
    listStudios(field).then(setList, (e: Error) => setError(e.message));
  }, [field]);
  useEffect(load, [load]);
  useEffect(() => {
    getOpcMeta().then(
      (m) => setFields(m.fields),
      (e: Error) => setError(e.message),
    );
  }, []);
  return (
    <div className="r-page op-page">
      <NavBar title="社区主理人" />
      <div className="r-scroll">
        {fields && (
          <Chips
            className="op-sticky"
            items={[['', '全部'], ...(Object.entries(fields) as [string, string][])]}
            value={field}
            onChange={setField}
          />
        )}
        {error && <ErrorState message={error} onRetry={load} />}
        <div className="op-list">
          {!list && !error && [0, 1, 2].map((i) => <i key={i} className="sk op-studio-sk wide" />)}
          {list?.length === 0 && <p className="cm-empty">这个领域还没有主理人</p>}
          {list?.map((s, i) => (
            <StudioCard key={s.id} s={s} i={i} onOpen={() => nav(`${OPC}/studio/${s.id}`)} />
          ))}
        </div>
      </div>
    </div>
  );
}
