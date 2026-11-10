import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { demoApi, type NewFeedback } from './api';
import Sheet from './Sheet';
import { useToast } from './ui';

/**
 * 意见反馈（D-115）：设置页「反馈问题」和对话里「回答不对」共用。提交后存在中台，
 * 运营平台「反馈工单」打开时拉过去分配处理。分类从中台读（docs/rules/feedback.md），这里不写死。
 */
export function FeedbackForm({
  entry,
  question = '',
  answer = '',
  onDone,
}: {
  entry: NewFeedback['entry'];
  question?: string;
  answer?: string;
  onDone: () => void;
}) {
  const toast = useToast();
  const [meta, setMeta] = useState<{ tags: Record<string, string>; content_max: number } | null>(null);
  const [error, setError] = useState('');
  const [tag, setTag] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    demoApi.feedbackMeta().then(setMeta, (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)));
  }, []);
  // 对话里的反馈可以只选分类不写字（问答本身就是内容）；设置页要写清楚遇到了什么
  const ready = !!tag && (entry === 'chat' || !!text.trim());

  const send = () => {
    setBusy(true);
    demoApi.feedback({ entry, tag, content: text.trim(), question, answer: answer.replaceAll('**', '') }).then(
      () => {
        navigator.vibrate?.(12);
        toast('收到了，谢谢反馈');
        onDone();
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };

  if (error) return <div className="dm-banner">没读到反馈分类：{error}</div>;
  return (
    <div className="dm-fb">
      {answer && (
        <div className="dm-fb-q">
          {question && <p>你问：{question}</p>}
          <p>
            回答：{answer.replaceAll('**', '').slice(0, 120)}
            {answer.length > 120 ? '…' : ''}
          </p>
        </div>
      )}
      <div className="dm-lf-st">{entry === 'chat' ? '哪里不对？' : '是哪方面的问题？'}</div>
      <div className="dm-fb-tags">
        {Object.entries(meta?.tags ?? {}).map(([label, code]) => (
          <button key={code} className={code === tag ? 'on' : ''} onClick={() => setTag(code)}>
            {label}
          </button>
        ))}
      </div>
      <textarea
        className="dm-os-input"
        rows={4}
        maxLength={meta?.content_max}
        placeholder={entry === 'chat' ? '说说正确的应该是什么（选填）' : '遇到了什么问题，或者希望加什么功能'}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="dm-btn dm-btn-lg dm-wide dm-btn-blue dm-fb-go" disabled={!ready || busy} onClick={send}>
        {busy ? '正在提交…' : '提交'}
      </button>
      <p className="dm-bk-note">反馈会交给平台运营同事处理，不会显示你的姓名和房号。</p>
    </div>
  );
}

/** 对话里点「回答不对」：从底部升起的面板 */
export function FeedbackSheet({
  question,
  answer,
  onClose,
}: {
  question: string;
  answer: string;
  onClose: () => void;
}) {
  return (
    <Sheet title="回答不对" onClose={onClose} fit>
      {(close) => <FeedbackForm entry="chat" question={question} answer={answer} onDone={close} />}
    </Sheet>
  );
}
