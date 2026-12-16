import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Empty, ErrorState, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { addMember, deleteMember, getMembers, getMeta, type Member, type Meta, updateMember } from '../api';
import { IosSheet } from '../RecipeControls';
import { NavBar } from '../RecipeNavBar';

interface Draft {
  id?: number;
  name: string;
  conditions: string[];
  allergies: string;
}

/** 家人饮食情况：谁高血压要少盐、谁糖尿病要控糖、孩子过敏什么。排菜谱时照这个来。 */
export default function Family() {
  const [meta, reloadMeta, metaErr] = useLoad(getMeta);
  const [list, reload, error] = useLoad(getMembers);
  const [draft, setDraft] = useState<Draft | null>(null);
  const toast = useToast();
  const [pendingRemoval, setPendingRemoval] = useState<Member | null>(null);
  const [removing, setRemoving] = useState(false);
  const closeRemove = () => {
    if (!removing) setPendingRemoval(null);
  };
  const remove = () => {
    if (!pendingRemoval || removing) return;
    setRemoving(true);
    deleteMember(pendingRemoval.id).then(
      () => {
        setRemoving(false);
        setPendingRemoval(null);
        reload();
      },
      (e: Error) => {
        setRemoving(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-page rc-page">
      <NavBar title="家人饮食情况" right={<Link to="/s/recipes/mine">我的菜谱</Link>} />
      <div className="r-scroll rc-scroll">
        {metaErr || error ? (
          <ErrorState
            message={metaErr || error}
            onRetry={() => {
              reloadMeta();
              reload();
            }}
          />
        ) : !meta || !list ? (
          <FamilySkeleton />
        ) : (
          <>
            <p className="rc-note">
              同户家人可以查看和编辑。智能菜谱仅按已勾选家人的明确忌口筛选，不根据病史定制。仅本次不参加，返回菜谱取消勾选即可。
            </p>
            {draft ? (
              <MemberForm
                meta={meta}
                draft={draft}
                onDone={() => {
                  setDraft(null);
                  reload();
                }}
                onCancel={() => setDraft(null)}
              />
            ) : list.length === 0 ? (
              <Empty>还没有登记家人</Empty>
            ) : (
              <div className="rc-list">
                {list.map((m) => (
                  <div key={m.id} className="rc-row">
                    <div className="rc-row-main">
                      <b>{m.name}</b>
                      <div className="rc-tags">
                        {m.condition_names.map((c) => (
                          <Pill key={c} tone="green">
                            {c}
                          </Pill>
                        ))}
                        {m.allergies && <Pill tone="red">不吃：{m.allergies}</Pill>}
                        {!m.condition_names.length && !m.allergies && <small>没有特别情况</small>}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="rc-x"
                      aria-label={`改${m.name}`}
                      onClick={() =>
                        setDraft({ id: m.id, name: m.name, conditions: m.conditions, allergies: m.allergies })
                      }
                    >
                      <Pencil size={18} />
                    </button>
                    <button
                      type="button"
                      className="rc-x"
                      aria-label={`删除${m.name}`}
                      onClick={() => setPendingRemoval(m)}
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {pendingRemoval && (
        <IosSheet
          title={`删除「${pendingRemoval.name}」的档案？`}
          className="rc-recipe-sheet"
          onClose={closeRemove}
          busy={removing}
        >
          <p className="rc-text">同户家人也会失去这条饮食档案。仅本次不参加，请回到菜谱取消勾选。</p>
          <div className="rc-form-actions">
            <Button kind="ghost" onClick={closeRemove} disabled={removing}>
              取消
            </Button>
            <Button kind="danger" onClick={remove} loading={removing}>
              删除档案
            </Button>
          </div>
        </IosSheet>
      )}
      {!draft && meta && list && (
        <div className="rc-actions">
          <Button
            disabled={list.length >= meta.limits.members}
            onClick={() => setDraft({ name: '', conditions: [], allergies: '' })}
          >
            <Plus size={20} />
            加一位家人
          </Button>
        </div>
      )}
    </div>
  );
}

function MemberForm({
  meta,
  draft,
  onDone,
  onCancel,
}: {
  meta: Meta;
  draft: Draft;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState(draft);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const toggle = (c: string) =>
    setD((x) => ({
      ...x,
      conditions: x.conditions.includes(c) ? x.conditions.filter((y) => y !== c) : [...x.conditions, c],
    }));
  const save = () => {
    setBusy(true);
    const body = { name: d.name, conditions: d.conditions, allergies: d.allergies };
    (d.id ? updateMember(d.id, body) : addMember(body)).then(onDone, (e: Error) => {
      setBusy(false);
      toast(e.message, 'err');
    });
  };
  return (
    <div className="r-card">
      <label className="rc-label" htmlFor="rc-name">
        怎么称呼
      </label>
      <input
        id="rc-name"
        className="rc-input"
        maxLength={meta.limits.name}
        placeholder="如：爷爷、小宝"
        value={d.name}
        onChange={(e) => setD({ ...d, name: e.target.value })}
      />
      <span className="rc-label">饮食情况（仅用于全家 AI 周菜谱）</span>
      <div className="rc-chips">
        {Object.entries(meta.conditions).map(([k, v]) => (
          <button key={k} type="button" aria-pressed={d.conditions.includes(k)} onClick={() => toggle(k)}>
            {v}
          </button>
        ))}
      </div>
      {d.conditions.length > 0 && (
        <p className="rc-hint">
          {d.conditions.map((c) => `${meta.conditions[c]}：${meta.condition_rules[c]}`).join('；')}
        </p>
      )}
      <label className="rc-label" htmlFor="rc-allergy">
        过敏、忌口（选填）
      </label>
      <input
        id="rc-allergy"
        className="rc-input"
        maxLength={meta.limits.allergies}
        placeholder="如：花生、虾，用顿号隔开"
        value={d.allergies}
        onChange={(e) => setD({ ...d, allergies: e.target.value })}
      />
      <div className="rc-form-actions">
        <Button kind="ghost" onClick={onCancel} disabled={busy}>
          取消
        </Button>
        <Button onClick={save} loading={busy} disabled={!d.name.trim()}>
          保存
        </Button>
      </div>
    </div>
  );
}

/** 家人列表：一行说明、白卡里一行一位家人（称呼、情况标签），右边改/删两个图标 */
function FamilySkeleton() {
  return (
    <Skeleton>
      <div className="rc-note">
        <SkText widths={['96%', '70%']} size={12} gap={8} style={{ paddingTop: 2 }} />
      </div>
      <div className="rc-list">
        {[
          ['爷爷', [52, 40]],
          ['奶奶', [52, 40]],
          ['我', [84]],
          ['小宝', [40, 64]],
        ].map(([k, tags]) => (
          <div key={k as string} className="rc-row">
            <div className="rc-row-main">
              <Sk w={36} h={17} r={6} style={{ margin: '4px 0 6px' }} />
              <div className="rc-tags">
                {(tags as number[]).map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位
                  <Sk key={i} w={w} h={20} r={10} />
                ))}
              </div>
            </div>
            <Sk w={18} h={18} r={4} style={{ margin: '0 13px' }} />
            <Sk w={18} h={18} r={4} style={{ margin: '0 13px' }} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
