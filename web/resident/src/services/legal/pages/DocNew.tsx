import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Empty, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, draftDoc, getMeta } from '../api';

const LONG = new Set(['reason', 'claims', 'facts', 'interest']);
const HINTS: Record<string, string> = {
  amount: '如：5000',
  repay_date: '如：2027 年 6 月 30 日',
  end_date: '如：2026 年 12 月 31 日',
  deadline: '如：2026 年 12 月 15 日',
  interest: '如：不计利息 / 年利率 3.65%',
  claims: '如：1. 支付拖欠工资 12000 元；2. 支付经济补偿金…',
  facts: '什么时候入职、做什么工作、发生了什么',
};

/** 模板还没回来：一张表（几项：项目名 + 输入框，最后一项是大框）+ 生成按钮 */
function FormSkeleton() {
  return (
    <Skeleton className="lg-form">
      {[42, 42, 84, 56].map((w, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
        <div key={k} className="lg-field">
          <Sk w={w} h={13} r={5} style={{ margin: '2px 0' }} />
          <Sk w="100%" h={48} r={12} />
        </div>
      ))}
      <div className="lg-field">
        <Sk w={56} h={13} r={5} style={{ margin: '2px 0' }} />
        <Sk w="100%" h={102} r={12} />
      </div>
      <Sk w="100%" h={50} r={12} />
    </Skeleton>
  );
}

/** 填表起草：按模板逐项填，交给 AI 生成全文（十几秒），生成后跳到全文页。 */
export default function DocNew() {
  const { template = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [meta, reload, error] = useLoad(getMeta);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const t = meta?.templates.find((x) => x.key === template);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!meta)
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="文书起草" />
        <div className="r-scroll">
          <FormSkeleton />
        </div>
      </div>
    );
  if (!t)
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="文书起草" />
        <Empty>没有这个模板</Empty>
      </div>
    );
  const ready = t.fields.every((f) => fields[f.key]?.trim());

  const submit = async () => {
    setSending(true);
    try {
      const d = await draftDoc(template, fields);
      navigate(`${BASE}/docs/${d.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setSending(false);
    }
  };

  return (
    <div className="r-page legal-page bl-page">
      <BillsHeader title={t.name} />
      <div className="r-scroll">
        <section className="lg-form">
          {t.fields.map((f) => (
            <div key={f.key} className="lg-field">
              <label htmlFor={`lg-f-${f.key}`}>{f.label}</label>
              {LONG.has(f.key) ? (
                <textarea
                  id={`lg-f-${f.key}`}
                  rows={3}
                  maxLength={meta.field_max}
                  value={fields[f.key] ?? ''}
                  placeholder={HINTS[f.key] ?? ''}
                  onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })}
                />
              ) : (
                <input
                  id={`lg-f-${f.key}`}
                  maxLength={meta.field_max}
                  inputMode={f.key === 'amount' ? 'decimal' : undefined}
                  value={fields[f.key] ?? ''}
                  placeholder={HINTS[f.key] ?? ''}
                  onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })}
                />
              )}
            </div>
          ))}
          <Button block loading={sending} disabled={!ready} onClick={() => void submit()}>
            {sending ? '正在起草，十几秒…' : '生成文书'}
          </Button>
        </section>
        <p className="legal-foot">每一项都要填。身份证号、签名不用填，生成后打印出来手写。{meta.disclaimer}。</p>
      </div>
    </div>
  );
}
