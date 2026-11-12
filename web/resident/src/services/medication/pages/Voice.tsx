import { PhoneCall, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { getVoice, setVoice, type Voice } from '../api';
import { stagger } from '../look';
import { usePatient } from '../patient';

const GENDERS: [Voice['gender'], string][] = [
  ['female', '女'],
  ['male', '男'],
  ['', '不说'],
];

function Form({ v, id, onSaved }: { v: Voice; id?: number; onSaved: (v: Voice) => void }) {
  const toast = useToast();
  const [gender, setGender] = useState(v.gender);
  const [custom, setCustom] = useState(v.custom);
  const [busy, setBusy] = useState(false);
  const changed = gender !== v.gender || custom.trim() !== v.custom;
  const save = () => {
    setBusy(true);
    setVoice({ gender, custom: custom.trim() }, id).then(
      (r) => {
        setBusy(false);
        toast(`好的，电话里会叫「${r.call_name}」`);
        onSaved(r);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <>
      <section className="md-voice-hero md-in" style={stagger(0)}>
        <span className="md-voice-ic">
          <PhoneCall size={26} strokeWidth={1.8} />
        </span>
        <small>电话里会这样叫{id ? '' : '您'}</small>
        <h2>{v.call_name}</h2>
        <p>
          到点发消息 30 分钟还没记，打到尾号 {v.phone_tail} 的手机。按 1 记吃了，按 2 过 10 分钟再打，最多打 2 次；晚上
          10 点到早上 7 点不打。
        </p>
      </section>
      <section className="md-card md-in" style={stagger(1)}>
        <div className="md-card-h">
          <h3>怎么称呼</h3>
          <span>{v.age ? `按 ${v.age} 岁叫` : '老人档案里没有年龄'}</span>
        </div>
        <fieldset className="md-seg" aria-label="性别">
          {GENDERS.map(([key, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={gender === key}
              className={gender === key ? 'on' : ''}
              onClick={() => setGender(key)}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <label className="md-fr col md-voice-fr">
          <span>自己定个称呼</span>
          <input
            value={custom}
            maxLength={10}
            placeholder="不填就按年龄叫，比如「王奶奶」"
            onChange={(e) => setCustom(e.target.value)}
          />
        </label>
        {changed && (
          <Button block loading={busy} onClick={save}>
            保存
          </Button>
        )}
      </section>
      <section className="md-card md-in" style={stagger(2)}>
        <div className="md-card-h">
          <h3>电话里会这么说</h3>
          <span>
            <Volume2 size={14} /> 慢一点，念 {v.play_count} 遍
          </span>
        </div>
        <p className="md-voice-say">{v.sample}</p>
        <p className="md-sub">外呼服务还在接入，现在测试环境只记录、不真打电话。</p>
      </section>
    </>
  );
}

/** 电话提醒（A5-37）：电话里怎么称呼、会说什么。本人和能帮着改的家人都能改。 */
export default function VoicePage() {
  const { id } = usePatient();
  const [loaded, reload, error] = useLoad(() => getVoice(id), [id]);
  const [saved, setSaved] = useState<Voice>();
  const v = saved ?? loaded;
  return (
    <div className="r-page md-page">
      <NavBar title="电话提醒" />
      <div className="r-scroll md-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !v ? (
          <Loading />
        ) : (
          <Form key={`${v.gender}${v.custom}`} v={v} id={id} onSaved={setSaved} />
        )}
      </div>
    </div>
  );
}
