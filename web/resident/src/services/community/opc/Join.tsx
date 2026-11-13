import { BadgeCheck, Clock3, Plus, Trash2, X, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import { getOpcMeta, type OpcMeta, type StudioService, saveStudio } from '../opc-api';
import { lookOf, tint } from './look';
import { OPC } from './Pane';

/**
 * 开手艺主页 / 改我的主页：招牌名、手艺分类、简介、有空的时间、会做的活和价格、标签。提交后都是「审核中」，
 * 社区运营审核完发站内信。已上线的改了要重新审核（rules/opc.py 的 STUDIO_FLOW），提交前说清楚。
 */
export default function Join() {
  const [meta, setMeta] = useState<OpcMeta>();
  const [error, setError] = useState('');
  const load = () => {
    setError('');
    getOpcMeta().then(setMeta, (e: Error) => setError(e.message));
  };
  useEffect(load, []);
  const title = meta?.mine ? '我的手艺主页' : '开个手艺主页';
  return (
    <div className="r-page op-page op-join">
      <NavBar title={title} />
      {error ? <ErrorState message={error} onRetry={load} /> : !meta ? <JoinSkeleton /> : <Form meta={meta} />}
    </div>
  );
}

function Form({ meta }: { meta: OpcMeta }) {
  const mine = meta.mine;
  const lim = meta.limits;
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(mine?.name ?? '');
  const [field, setField] = useState(mine?.field ?? '');
  const [intro, setIntro] = useState(mine?.intro ?? '');
  const [available, setAvailable] = useState(mine?.available ?? '');
  const [services, setServices] = useState<StudioService[]>(mine?.services ?? [{ name: '', price: '' }]);
  const [tags, setTags] = useState<string[]>(mine?.tags ?? []);
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);

  const filled = services.filter((s) => s.name.trim());
  const missing = !name.trim()
    ? '写个招牌名'
    : !field
      ? '选一个手艺分类'
      : !intro.trim()
        ? '写几句简介'
        : !filled.length && '至少写一样会做的活';
  const setService = (i: number, patch: Partial<StudioService>) =>
    setServices((list) => list.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const addTag = () => {
    const t = tag.trim().slice(0, lim.tag);
    if (t && !tags.includes(t) && tags.length < lim.tags) setTags([...tags, t]);
    setTag('');
  };

  const submit = async () => {
    if (missing) return toast(missing);
    if (mine?.status === 'approved' && !window.confirm('改了主页要重新审核，审核期间先不展示，确定提交？')) return;
    setBusy(true);
    try {
      const saved = await saveStudio({ name, field, intro, available, services: filled, tags });
      toast('提交好了，社区运营审核完会发消息给你');
      nav(`${OPC}/studio/${saved.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="r-scroll">
        {mine ? (
          <Status status={mine.status} name={mine.status_name} reason={mine.reject_reason} />
        ) : (
          <section className="op-join-hero">
            <h2>把你的手艺亮出来</h2>
            <p>
              修家电、做蛋糕、教孩子、陪老人看病……楼上楼下的邻居就是你的回头客。审核通过后，邻居能在「接单赚钱」里找到你，有事会直接找你，你也能接「找人帮忙」里的需求。
            </p>
            <ul>
              <li>免费开</li>
              <li>私信谈，不露手机号</li>
              <li>钱线下结，平台不抽成</li>
            </ul>
          </section>
        )}

        <section className="op-card op-form">
          <label className="op-field-in">
            <span>招牌名</span>
            <input
              value={name}
              maxLength={lim.name}
              onChange={(e) => setName(e.target.value)}
              placeholder="比如：老马家电维修、芳姐私房烘焙"
            />
            <em>
              {name.length}/{lim.name}
            </em>
          </label>

          <div className="op-field-in">
            <span>手艺分类</span>
            <div className="op-fields">
              {Object.entries(meta.fields).map(([k, label]) => {
                const { icon: Icon, color } = lookOf(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={field === k ? 'on' : ''}
                    style={tint(color)}
                    aria-pressed={field === k}
                    onClick={() => setField(k)}
                  >
                    <Icon size={18} strokeWidth={1.9} />
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="op-field-in">
            <span>简介</span>
            <textarea
              value={intro}
              maxLength={lim.intro}
              rows={4}
              onChange={(e) => setIntro(e.target.value)}
              placeholder="做了几年、做过什么、有什么特别的，邻居看了才放心找你"
            />
            <em>
              {intro.length}/{lim.intro}
            </em>
          </label>

          <label className="op-field-in">
            <span>什么时候有空</span>
            <input
              value={available}
              maxLength={lim.available}
              onChange={(e) => setAvailable(e.target.value)}
              placeholder="比如：工作日晚上、周末全天，可不填"
            />
            <em>
              {available.length}/{lim.available}
            </em>
          </label>
        </section>

        <section className="op-card op-form">
          <div className="op-h-row">
            <h2 className="op-h">会做的活</h2>
            <small>
              {services.length}/{lim.services}
            </small>
          </div>
          {services.map((s, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 服务行没有编号，按位置增删
            <div key={i} className="op-svc-row">
              <input
                value={s.name}
                maxLength={lim.service_name}
                onChange={(e) => setService(i, { name: e.target.value })}
                placeholder="活儿，如：空调清洗"
              />
              <input
                value={s.price}
                maxLength={lim.service_price}
                onChange={(e) => setService(i, { price: e.target.value })}
                placeholder="价格，如：上门 50 元起"
              />
              {services.length > 1 && (
                <button
                  type="button"
                  aria-label="删掉这项"
                  onClick={() => setServices(services.filter((_, k) => k !== i))}
                >
                  <Trash2 size={17} />
                </button>
              )}
            </div>
          ))}
          {services.length < lim.services && (
            <button
              type="button"
              className="op-add"
              onClick={() => setServices([...services, { name: '', price: '' }])}
            >
              <Plus size={16} />
              再加一项
            </button>
          )}
        </section>

        <section className="op-card op-form">
          <div className="op-h-row">
            <h2 className="op-h">标签</h2>
            <small>
              {tags.length}/{lim.tags}，可不填
            </small>
          </div>
          <div className="op-tags edit">
            {tags.map((t) => (
              <span key={t}>
                {t}
                <button type="button" aria-label={`去掉${t}`} onClick={() => setTags(tags.filter((x) => x !== t))}>
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
          {tags.length < lim.tags && (
            <div className="op-tag-in">
              <input
                value={tag}
                maxLength={lim.tag}
                onChange={(e) => setTag(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
                placeholder="如：老师傅、当天上门"
                enterKeyHint="done"
              />
              <button type="button" onClick={addTag} disabled={!tag.trim()}>
                添加
              </button>
            </div>
          )}
        </section>
        <p className="op-note">
          提交后由社区运营审核，一般一个工作日内。主页只显示昵称和楼栋单元，不显示门牌号和手机号，别在简介里写电话、微信，邻居会在私信里找你。
        </p>
      </div>
      <div className="op-bar">
        <Button block loading={busy} onClick={submit}>
          {mine ? '提交修改' : '提交审核'}
        </Button>
      </div>
    </>
  );
}

function Status({ status, name, reason }: { status: string; name: string; reason: string }) {
  const Icon = status === 'approved' ? BadgeCheck : status === 'pending' ? Clock3 : XCircle;
  return (
    <section className={`op-card op-mine st-${status}`}>
      <Icon size={20} />
      <p>
        {name}
        {status === 'rejected' && `：${reason}`}
        {status === 'pending' && '，可以继续改，改完再提交'}
      </p>
    </section>
  );
}

/** 开主页的骨架：还不知道开没开过，按最常见的「没开过」画——顶上蓝色说明卡、
 * 第一张表单卡（招牌名、手艺分类九格、简介、有空的时间，小标题照常显示）、「会做的活」卡；底栏提交按钮先占位 */
function JoinSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll op-skel">
        <Sk w="calc(100% - 32px)" h={260} r={24} style={{ margin: '14px 16px 0' }} />
        <section className="op-card op-form">
          <div className="op-field-in">
            <span>招牌名</span>
            <Sk w="100%" h={46} r={12} />
          </div>
          <div className="op-field-in">
            <span>手艺分类</span>
            <div className="op-fields sk-fields">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <Sk key={i} w="100%" r={14} />
              ))}
            </div>
          </div>
          <div className="op-field-in">
            <span>简介</span>
            <Sk w="100%" h={112} r={12} />
          </div>
          <div className="op-field-in">
            <span>什么时候有空</span>
            <Sk w="100%" h={46} r={12} />
          </div>
        </section>
        <section className="op-card op-form">
          <div className="op-h-row">
            <h2 className="op-h">会做的活</h2>
          </div>
          <div className="op-svc-row" style={{ animation: 'none', marginTop: 0 }}>
            <Sk w="100%" h={46} r={12} />
            <Sk w="100%" h={46} r={12} />
          </div>
          <Sk w="100%" h={42} r={12} style={{ marginTop: -8 }} />
        </section>
      </Skeleton>
      <div className="op-bar">
        <Sk w="100%" h={50} r={12} />
      </div>
    </>
  );
}
