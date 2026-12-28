import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AppleChipGroup,
  Button,
  Emoji,
  ErrorState,
  NavBar,
  Pill,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { type Answer, ask, distanceText, getPets, getQuestions, type Place } from '../api';

const SAMPLES = ['猫咪换粮要注意什么？', '狗狗多久洗一次澡？', '打完疫苗能洗澡吗？'];

/** 宠物健康问答：选哪只、说说怎么了，AI 回答；说到抽搐、误食这类紧急情况，最上面提示尽快去宠物医院。 */
export default function Ask() {
  const toast = useToast();
  const [pets] = useLoad(getPets);
  const [history, reload, error] = useLoad(getQuestions);
  const [petId, setPetId] = useState<number>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer>();

  const send = () => {
    setBusy(true);
    ask(text, petId)
      .then((a) => {
        setAnswer(a);
        setText('');
        reload();
      })
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="r-page pt-page">
      <NavBar title="宠物健康问答" />
      <div className="r-scroll pt-scroll">
        {answer && <AnswerCard a={answer} />}
        <div className="r-card">
          {pets && pets.length > 0 && (
            <>
              <span className="pt-label">问的是哪只</span>
              <AppleChipGroup
                options={pets.map((p) => ({ value: String(p.id), label: p.name }))}
                value={petId === undefined ? '' : String(petId)}
                onChange={(v) => {
                  const nextId = Number(v);
                  setPetId(petId === nextId ? undefined : nextId);
                }}
                ariaLabel="选择提问的宠物"
                variant="chips"
                layout="wrap"
              />
            </>
          )}
          <label className="pt-label" htmlFor="pt-q" style={pets?.length ? undefined : { marginTop: 0 }}>
            说说怎么了
          </label>
          <textarea
            id="pt-q"
            className="pt-input"
            maxLength={300}
            placeholder="如：猫咪两天没怎么吃东西，精神还行"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div style={{ marginTop: 8 }}>
            <AppleChipGroup
              options={SAMPLES}
              value={SAMPLES.includes(text) ? text : ''}
              onChange={(s) => setText(s)}
              ariaLabel="常见问题示例"
              variant="chips"
              layout="wrap"
            />
          </div>
          <div className="pt-form-actions">
            <Button loading={busy} disabled={!text.trim()} onClick={send}>
              {busy ? 'AI 正在想…' : '问一问'}
            </Button>
          </div>
        </div>
        <p className="pt-note">
          回答由 AI 生成，仅供参考，不替代兽医诊断；抽搐、误食、出血、呼吸困难请直接去宠物医院。
        </p>
        <h3 className="r-sec-title">问过的</h3>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !history ? (
          <HistorySkeleton />
        ) : history.length === 0 ? (
          <p className="pt-note">还没问过</p>
        ) : (
          history.filter((h) => h.id !== answer?.id).map((h) => <AnswerCard key={h.id} a={h} compact />)
        )}
      </div>
    </div>
  );
}

function AnswerCard({ a, compact }: { a: Answer; compact?: boolean }) {
  return (
    <>
      {a.urgent && !compact && (
        <div className="pt-urgent">
          <Emoji e="🚨" size={19} />
          <span>情况可能紧急，请尽快带它去宠物医院。</span>
        </div>
      )}
      <div className="r-card">
        <p className="pt-q">
          {a.pet_name && `${a.pet_name}：`}
          {a.question}
        </p>
        <p className="pt-answer">{a.answer}</p>
        <div className="pt-meta">
          <Pill tone="blue">{a.label}</Pill>
          {a.urgent && <Pill tone="red">建议就医</Pill>}
          {!compact && <span>{a.disclaimer}</span>}
        </div>
      </div>
      {!compact && a.hospitals && a.hospitals.length > 0 && <Hospitals list={a.hospitals} />}
    </>
  );
}

function Hospitals({ list }: { list: Place[] }) {
  return (
    <div className="pt-list">
      {list.map((h) => (
        <Link key={h.id} to={`/s/community/shop/${h.id}`} className="pt-row">
          <div className="pt-row-main">
            <b>{h.name}</b>
            <small>
              {distanceText(h.distance_m)} · {h.landmark}
            </small>
          </div>
          <Pill tone="red">宠物医院</Pill>
        </Link>
      ))}
    </div>
  );
}

/** 问过的：两张问答卡（加粗的问题一行、AI 回答几行、「AI 生成」等标签） */
function HistorySkeleton() {
  return (
    <Skeleton>
      {[
        ['96%', '92%', '98%', '40%'],
        ['94%', '88%', '62%'],
      ].map((lines) => (
        <div key={lines.length} className="r-card">
          <Sk w="78%" h={16} r={5} style={{ marginBottom: 12 }} />
          <SkText widths={lines} size={16} gap={12} />
          <div className="pt-meta">
            <Sk w={58} h={22} r={11} />
            <Sk w={62} h={22} r={11} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}
