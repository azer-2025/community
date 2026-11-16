import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { dayText, getReferrals, refer } from '../api';

/** 转专业心理咨询师：留电话和方便的时间，建一条转介记录；看之前申请的状态。 */
export default function Refer() {
  const [params] = useSearchParams();
  const from = params.get('from') === 'chat' || params.get('from') === 'test' ? params.get('from')! : 'self';
  const toast = useToast();
  const [list, reload, error] = useLoad(getReferrals);
  const [phone, setPhone] = useState('');
  const [prefer, setPrefer] = useState('');
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const pending = list?.find((r) => r.status === 'pending');

  const submit = async () => {
    setSending(true);
    try {
      await refer({ source: from, phone: phone.trim(), prefer: prefer.trim(), note: note.trim() });
      toast('已转给咨询师，会尽快联系你');
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="r-page mi-page">
      <NavBar title="转专业咨询师" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !list ? (
          <ReferSkeleton />
        ) : (
          <>
            {pending ? (
              <section className="mi-result">
                <CheckCircle2 size={36} className="mi-ok" />
                <h2>已经帮你转过去了</h2>
                <p>
                  社区合作的心理咨询师会打 {pending.phone} 联系你{pending.prefer ? `（${pending.prefer}）` : ''}
                  。等待的时候如果很难受，随时打援助热线 400-161-9995。
                </p>
              </section>
            ) : (
              <section className="mi-form">
                <p className="mi-form-t">
                  留个能打通的电话，社区合作的专业心理咨询师会联系你，约时间聊一聊。你写的内容只有咨询师能看到。
                </p>
                <label>
                  <span>联系电话</span>
                  <input
                    inputMode="tel"
                    maxLength={12}
                    value={phone}
                    placeholder="手机号或座机"
                    onChange={(e) => setPhone(e.target.value.replace(/[^\d]/g, ''))}
                  />
                </label>
                <label>
                  <span>方便接电话的时间（选填）</span>
                  <input
                    maxLength={60}
                    value={prefer}
                    placeholder="如：工作日晚上 7 点后"
                    onChange={(e) => setPrefer(e.target.value)}
                  />
                </label>
                <label>
                  <span>想先告诉咨询师的话（选填）</span>
                  <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
                <Button block loading={sending} disabled={phone.length < 7} onClick={() => void submit()}>
                  转给专业咨询师
                </Button>
              </section>
            )}
            {list.length > 0 && (
              <>
                <h3 className="mi-h3">我的申请</h3>
                <div className="mi-list">
                  {list.map((r) => (
                    <div key={r.id} className="mi-row">
                      <span>
                        <b>{r.source_name}申请</b>
                        <small>
                          {dayText(r.created_at)} · {r.phone}
                        </small>
                      </span>
                      <Pill tone={r.status === 'pending' ? 'orange' : r.status === 'contacted' ? 'blue' : 'gray'}>
                        {r.status_name}
                      </Pill>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 留电话表单：两行说明、电话 / 方便的时间 / 想说的话三栏（小标题 + 输入框）、提交按钮 */
function ReferSkeleton() {
  return (
    <Skeleton>
      <section className="mi-form">
        <SkText widths={['96%', '92%', '60%']} size={14} gap={10} />
        {[
          [56, 48],
          [150, 48],
          [160, 92],
        ].map(([w, h]) => (
          <div key={w} className="mi-sk-field">
            <Sk w={w} h={12} />
            <Sk w="100%" h={h} r={12} />
          </div>
        ))}
        <Sk w="100%" h={44} r={12} />
      </section>
    </Skeleton>
  );
}
