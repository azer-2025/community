import { Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button, ErrorState, PhotoPicker, Sk, Skeleton, useLoad, usePhotoPicker, useToast } from '../components';
import { SubPage } from './Layout';
import { getRepair, getRepairMeta, submitRepair } from './repair-api';
import { shortTime } from './ui';

export function RepairForm({ back, onSubmitted }: { back: () => void; onSubmitted: (no: string) => void }) {
  const [meta, reload, error] = useLoad(getRepairMeta);
  return (
    <SubPage title="提交报修" back={back} gray>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : meta ? (
        <RepairFields meta={meta} onSubmitted={onSubmitted} />
      ) : (
        <Skeleton className="dm-tkl">
          <Sk w="100%" h={290} />
        </Skeleton>
      )}
    </SubPage>
  );
}

function RepairFields({
  meta,
  onSubmitted,
}: {
  meta: Awaited<ReturnType<typeof getRepairMeta>>;
  onSubmitted: (no: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [urgency, setUrgency] = useState(meta.default_urgency);
  const [key] = useState(() => crypto.randomUUID?.() ?? `repair-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const [busy, setBusy] = useState(false);
  const photos = usePhotoPicker(meta.max_photos);
  const toast = useToast();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || photos.busy || photos.failed) return;
    if (title.trim().length < 2 || !description.trim() || !category) {
      toast('请选择分类，填写标题、具体位置和问题描述', 'err');
      return;
    }
    setBusy(true);
    try {
      const ticket = await submitRepair({
        title: title.trim(),
        description: description.trim(),
        category,
        urgency,
        photo_ids: photos.ids,
        idempotency_key: key,
      });
      photos.clear();
      toast('报修已提交');
      onSubmitted(ticket.no);
    } catch (e) {
      toast(e instanceof Error ? e.message : '提交失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <form className="dm-tkl" onSubmit={submit}>
      <div className="r-card dm-repair-fields">
        <div>
          <span>报修房屋</span>
          <b>{meta.address}</b>
        </div>
        <label>
          报修分类
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">请选择分类</option>
            {meta.categories.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          紧急程度
          <select value={urgency} onChange={(event) => setUrgency(event.target.value)}>
            {Object.entries(meta.urgencies).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          标题
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={100}
            placeholder="如：厨房水槽漏水"
          />
        </label>
        <label>
          具体位置和问题描述
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={2000}
            rows={4}
            placeholder="如：厨房水槽下的软管一直滴水"
          />
        </label>
        <div>
          <span>照片（选填）</span>
          <PhotoPicker picker={photos} hint={`最多 ${meta.max_photos} 张，建议拍清问题位置`} />
        </div>
      </div>
      <Button type="submit" block loading={busy} disabled={photos.busy || photos.failed}>
        <Send size={18} />
        提交报修
      </Button>
    </form>
  );
}

export function RepairProgress({ no, back }: { no: string; back: () => void }) {
  const [data, reload, error] = useLoad(() => getRepair(no), [no], true);
  return (
    <SubPage title="报修进度" back={back} gray>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <Skeleton className="dm-tkl">
          <Sk w="100%" h={140} />
          <Sk w="100%" h={140} />
        </Skeleton>
      ) : (
        <div className="dm-tkl">
          <article className="r-card dm-repair-result">
            <div className="dm-tk-h">
              <span className="dm-st">{data.status_name}</span>
              <span className="dm-mute">{data.no}</span>
            </div>
            <h2>{data.title}</h2>
            <small>
              {data.address} · {data.category} · {data.urgency_name}
            </small>
            <small>提交于 {shortTime(data.created_at)}</small>
            <p>{data.description}</p>
          </article>
          <article className="r-card dm-repair-result">
            <h2>处理记录</h2>
            <ol className="dm-repair-events">
              {data.events.map((event, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 工单处理记录只会在末尾追加
                <li key={i}>
                  <strong>{event.action}</strong>
                  <small>
                    {shortTime(event.at)} · {event.actor}
                  </small>
                  {event.note && <p>{event.note}</p>}
                  {event.photos.map((photo, index) => (
                    <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer">
                      <img src={photo.thumb} alt={`${event.action}照片 ${index + 1}`} loading="lazy" />
                    </a>
                  ))}
                </li>
              ))}
            </ol>
          </article>
          <Button kind="ghost" block onClick={reload}>
            刷新进度
          </Button>
        </div>
      )}
    </SubPage>
  );
}
