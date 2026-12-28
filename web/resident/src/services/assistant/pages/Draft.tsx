import { ChevronRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, createDraft, getDrafts, getMeta } from '../api';
import { rise } from '../parts';

/** 起草：选微信消息还是邮件、场景、语气，写几句要点 → AI 起草 → 结果页复制。下面是起草过的。 */
export default function Draft() {
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const [list] = useLoad(getDrafts);
  const [kind, setKind] = useState('message');
  const [scene, setScene] = useState('leave');
  const [tone, setTone] = useState('warm');
  const [to, setTo] = useState('');
  const [points, setPoints] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const navigate = useNavigate();
  const toast = useToast();

  const go = async () => {
    if (!points.trim()) return setErr('写几句要点吧：什么事、什么时候、想说什么');
    setErr('');
    setBusy(true);
    try {
      const d = await createDraft({ kind, scene, tone, to, points });
      navigate(`${BASE}/d/${d.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="r-page as-page">
      <NavBar title="起草消息" />
      <div className="r-scroll as-scroll">
        {metaError ? (
          <ErrorState message={metaError} onRetry={reloadMeta} />
        ) : !meta ? (
          <DraftSkeleton />
        ) : (
          <>
            <div className="as-in" style={rise(0)}>
              <AppleChipGroup
                options={Object.entries(meta.draft_kinds).map(([k, name]) => ({
                  value: k,
                  label: name,
                  icon: <Emoji e={k === 'email' ? '✉️' : '💬'} size={17} />,
                }))}
                value={kind}
                onChange={setKind}
                ariaLabel="选择起草类型"
                variant="track"
                fullWidth
              />
            </div>
            <div className="as-form as-in" style={rise(1)}>
              <div className="as-field">
                <span>用来做什么</span>
                <AppleChipGroup
                  options={Object.entries(meta.draft_scenes).map(([k, name]) => ({ value: k, label: name }))}
                  value={scene}
                  onChange={setScene}
                  ariaLabel="选择使用场景"
                  variant="chips"
                  layout="wrap"
                />
              </div>
              <div className="as-field">
                <span>语气</span>
                <AppleChipGroup
                  options={Object.entries(meta.draft_tones).map(([k, name]) => ({ value: k, label: name }))}
                  value={tone}
                  onChange={setTone}
                  ariaLabel="选择语气"
                  variant="chips"
                  layout="wrap"
                />
              </div>
              <label className="as-field">
                <span>发给谁（可不填）</span>
                <input
                  value={to}
                  maxLength={40}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder="比如：王经理、李老师"
                />
              </label>
              <label className="as-field">
                <span>要点</span>
                <textarea
                  value={points}
                  maxLength={meta.points_max}
                  onChange={(e) => setPoints(e.target.value)}
                  placeholder="比如：明天下午要带妈妈去医院复查，请半天假，周报今晚发"
                />
                <small className="as-count">
                  {points.length}/{meta.points_max}
                </small>
              </label>
              {err && <p className="as-err">{err}</p>}
            </div>
            {list && list.items.length > 0 && (
              <>
                <div className="as-sec">
                  <h3>
                    起草过的<em>{list.items.length}</em>
                  </h3>
                </div>
                <div className="as-list">
                  {list.items.map((d, k) => (
                    <Link key={d.id} to={`${BASE}/d/${d.id}`} className="as-card as-in" style={rise(k)}>
                      <span className="as-card-top">
                        <b>{d.subject || d.content.split('\n')[0]}</b>
                        <ChevronRight size={18} className="as-go" />
                      </span>
                      <span className="as-meta">
                        <span className="as-tag">{d.kind_name}</span>
                        <span className="as-tag gray">{d.scene_name}</span>
                        {d.to && <span>给 {d.to}</span>}
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
      <div className="as-bar">
        <Button onClick={go} loading={busy} disabled={!meta}>
          <Sparkles size={18} />
          {busy ? '正在起草' : 'AI 起草'}
        </Button>
      </div>
    </div>
  );
}

/** 起草表单骨架：微信/邮件两段切换、场景七个胶囊、语气三个胶囊、发给谁框、要点大框（字段名照常） */
function DraftSkeleton() {
  return (
    <Skeleton>
      <div className="as-seg">
        {[0, 1].map((k) => (
          <span key={k} className={`as-sk-seg${k === 0 ? ' on' : ''}`}>
            <Sk w={80} h={15} />
          </span>
        ))}
      </div>
      <div className="as-form">
        <div className="as-field">
          <span>用来做什么</span>
          <div className="as-chips">
            {[60, 60, 60, 60, 60, 90, 90].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
              <Sk key={i} w={w} h={38} r={19} className="as-sk-chip" />
            ))}
          </div>
        </div>
        <div className="as-field">
          <span>语气</span>
          <div className="as-chips">
            {[60, 60, 60].map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位胶囊
              <Sk key={i} w={w} h={38} r={19} className="as-sk-chip" />
            ))}
          </div>
        </div>
        <div className="as-field">
          <span>发给谁（可不填）</span>
          <Sk w="100%" h={48} r={14} className="as-sk-soft" />
        </div>
        <div className="as-field">
          <span>要点</span>
          <Sk w="100%" h={120} r={14} className="as-sk-soft" />
        </div>
      </div>
    </Skeleton>
  );
}
