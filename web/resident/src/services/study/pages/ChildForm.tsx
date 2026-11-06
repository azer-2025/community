import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { createChild, getChildren } from '../api';

/** 给孩子建档案（B2-51、B2-52）：只记称呼、年级、每天时长，家长单独同意儿童个人信息处理规则。 */
export default function ChildForm() {
  const navigate = useNavigate();
  const toast = useToast();
  const [data, reload, error] = useLoad(getChildren);
  const [nickname, setNickname] = useState('');
  const [grade, setGrade] = useState('');
  const [minutes, setMinutes] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (error || !data)
    return (
      <div className="r-page">
        <NavBar title="给孩子建档案" />
        <div className="r-scroll">{error ? <ErrorState message={error} onRetry={reload} /> : <Loading />}</div>
      </div>
    );
  const m = data.minutes;
  const value = minutes ?? m.default;
  const ready = nickname.trim() && grade && consent;
  const submit = async () => {
    setBusy(true);
    try {
      await createChild({ nickname: nickname.trim(), grade, daily_minutes: value, consent });
      navigate('/s/study/', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page">
      <NavBar title="给孩子建档案" />
      <div className="r-scroll st-form">
        <label className="st-label" htmlFor="st-nick">
          怎么称呼孩子
        </label>
        <input
          id="st-nick"
          className="st-input"
          placeholder="填小名就行，比如「豆豆」"
          maxLength={data.nickname_max}
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
        />
        <p className="st-hint">成长伙伴会这样叫孩子。不用填真名。</p>

        <span className="st-label">年级</span>
        <div className="st-grades">
          {data.grades.map((g) => (
            <button
              key={g}
              className={`st-chip${g === grade ? ' on' : ''}`}
              aria-pressed={g === grade}
              onClick={() => setGrade(g)}
            >
              {g}
            </button>
          ))}
        </div>

        <span className="st-label">每天最多用多久</span>
        <div className="st-stepper">
          <button
            aria-label="少 10 分钟"
            disabled={value <= m.min}
            onClick={() => setMinutes(Math.max(m.min, value - m.step))}
          >
            <Minus size={20} />
          </button>
          <strong>
            {value} <small>分钟</small>
          </strong>
          <button
            aria-label="多 10 分钟"
            disabled={value >= m.max}
            onClick={() => setMinutes(Math.min(m.max, value + m.step))}
          >
            <Plus size={20} />
          </button>
        </div>
        <p className="st-hint">
          可以在 {m.min}～{m.max} 分钟之间调。连续用 30 分钟会提醒休息，晚上 10 点到早上 6 点不能用。
        </p>

        <div className="r-card st-consent">
          <h4>儿童个人信息处理规则</h4>
          <ul>
            <li>只记孩子的称呼、年级和您定的时长，不收集姓名、学校、住址。</li>
            <li>孩子拍的题目照片 7 天后自动删除；错题本只留题目文字和讲解要点。</li>
            <li>学习记录只有登记在档案里的家长能看，物业看不到。</li>
            <li>您删除档案后，孩子的学习记录、错题本、周报一起删除。</li>
          </ul>
          <label className="st-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            我是孩子的家长，已阅读并同意以上规则
          </label>
        </div>
      </div>
      <div className="st-bar">
        <Button block onClick={submit} disabled={!ready} loading={busy}>
          建好档案
        </Button>
      </div>
    </div>
  );
}
