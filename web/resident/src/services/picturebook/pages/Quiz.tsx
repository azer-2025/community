import { CircleCheck, CircleX, PartyPopper } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../../components';
import type { Question } from '../api';

/**
 * 读完的 3 个问题：选好再交，交了显示对错和解释。answers 有值（答过、或家长看）时直接显示结果。
 * submit 返回带答案的题目（后端答完才给答案）。
 */
export function Quiz({
  questions,
  answered,
  submit,
}: {
  questions: Question[];
  answered: number[];
  submit?: (answers: number[]) => Promise<Question[] | null>;
}) {
  const [picked, setPicked] = useState<number[]>(answered.length ? answered : questions.map(() => -1));
  const [shown, setShown] = useState<Question[] | null>(answered.length ? questions : null);
  const [busy, setBusy] = useState(false);
  const right = shown ? picked.filter((a, i) => a === shown[i].answer).length : 0;

  const send = async () => {
    if (!submit) return;
    setBusy(true);
    const got = await submit(picked);
    setBusy(false);
    if (got) setShown(got);
  };

  return (
    <div className="pb-quiz kd-rise">
      <h3>
        <PartyPopper size={20} />
        读完啦！考考你
      </h3>
      {shown && (
        <p className="pb-quiz-sum">
          答对了 {right} 道{right === questions.length ? '，全对，太厉害了！' : '，没关系，看看下面的解释～'}
        </p>
      )}
      {(shown ?? questions).map((q, i) => (
        <div key={q.q} className="pb-q">
          <strong>
            {i + 1}. {q.q}
          </strong>
          <div className="pb-opts">
            {q.options.map((o, j) => {
              const mine = picked[i] === j;
              const cls = shown ? (j === q.answer ? 'right' : mine ? 'wrong' : '') : mine ? 'on' : '';
              return (
                <button
                  key={o}
                  type="button"
                  className={`pb-opt ${cls}`}
                  disabled={!!shown || !submit}
                  onClick={() => setPicked(picked.map((x, k) => (k === i ? j : x)))}
                >
                  {shown && j === q.answer && <CircleCheck size={16} />}
                  {shown && mine && j !== q.answer && <CircleX size={16} />}
                  {o}
                </button>
              );
            })}
          </div>
          {shown && q.why && <small className="pb-why">{q.why}</small>}
        </div>
      ))}
      {!shown && submit && (
        <Button block onClick={send} loading={busy} disabled={picked.includes(-1)}>
          交答案
        </Button>
      )}
    </div>
  );
}
