import { Send } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  Emoji,
  ErrorState,
  NavBar,
  SegmentedControl,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, type ComplaintKind, createComplaint, getComplaints, requestKey } from '../api';

export default function Form() {
  const [meta, reload, error] = useLoad(getComplaints);
  const [kind, setKind] = useState<ComplaintKind>('complaint');
  const [category, setCategory] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [key] = useState(requestKey);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (!category || !title.trim() || !content.trim()) {
      toast('请选择类别并填写标题和内容', 'err');
      return;
    }
    setBusy(true);
    try {
      const saved = await createComplaint({
        kind,
        category,
        title: title.trim(),
        content: content.trim(),
        request_key: key,
      });
      toast('已提交给物业');
      navigate(`${BASE}/${saved.id}`, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '提交失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page cp-page">
      <NavBar title="提交投诉建议" />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !meta ? (
        <Skeleton className="r-card">
          <Sk w="100%" h={38} />
          <Sk w="100%" h={130} style={{ marginTop: 18 }} />
        </Skeleton>
      ) : (
        <>
          <form id="complaint-form" className="r-scroll cp-scroll" onSubmit={submit}>
            <div className="r-card cp-form-intro">
              <Emoji e="🏠" size={23} tile={44} color="#3370ff" />
              <span>
                <b>把问题说清楚</b>
                <small>留下具体位置和情况，物业能更快处理。</small>
              </span>
            </div>
            <div className="r-card cp-form">
              <span className="cp-label">提交类型</span>
              <SegmentedControl
                ariaLabel="投诉或建议"
                value={kind}
                onChange={setKind}
                options={Object.entries(meta.kinds).map(([value, label]) => ({
                  value: value as ComplaintKind,
                  label,
                }))}
              />
              <span className="cp-label">事项类别</span>
              <div className="cp-chips">
                {Object.entries(meta.categories).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={category === value}
                    onClick={() => setCategory(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="cp-label" htmlFor="cp-title">
                标题
              </label>
              <input
                id="cp-title"
                className="cp-input"
                maxLength={80}
                value={title}
                placeholder="如：三楼楼道堆放纸箱"
                onChange={(event) => setTitle(event.target.value)}
              />
              <label className="cp-label" htmlFor="cp-content">
                具体情况
              </label>
              <textarea
                id="cp-content"
                className="cp-input"
                rows={7}
                maxLength={2000}
                value={content}
                placeholder="写清发生位置、时间和您希望怎么处理"
                onChange={(event) => setContent(event.target.value)}
              />
            </div>
          </form>
          <div className="cp-actions">
            <Button type="submit" form="complaint-form" block loading={busy}>
              <Send size={19} />
              提交给物业
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
