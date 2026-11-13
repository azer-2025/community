import { PhoneCall, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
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

/** 设置还没回来：称呼大卡（电话图标、叫什么、三行说明）+「怎么称呼」卡（男女选择、自定称呼输入框）+「电话里会这么说」卡（一段话术） */
function VoiceSkeleton() {
  return (
    <Skeleton>
      <section className="md-voice-hero md-sk-hero">
        <Sk w={52} h={52} r={18} style={{ margin: '0 auto' }} />
        <Sk w={110} h={13} r={5} style={{ margin: '13px auto 8px' }} />
        <Sk w={96} h={30} r={8} style={{ margin: '0 auto 12px' }} />
        <SkText widths={['92%', '96%', '50%']} size={13} gap={8} style={{ alignItems: 'center' }} />
      </section>
      <section className="md-card">
        <div className="md-card-h">
          <h3>怎么称呼</h3>
          <Sk w={70} h={13} r={5} />
        </div>
        <Sk w="100%" h={48} r={14} />
        <div className="md-fr col md-voice-fr">
          <span>自己定个称呼</span>
          <Sk w="100%" h={44} r={12} />
        </div>
      </section>
      <section className="md-card">
        <div className="md-card-h">
          <h3>电话里会这么说</h3>
          <Sk w={100} h={13} r={5} />
        </div>
        <div className="md-voice-say">
          <SkText widths={['94%', '90%', '96%', '70%']} size={17} gap={12} />
        </div>
      </section>
    </Skeleton>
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
          <VoiceSkeleton />
        ) : (
          <Form key={`${v.gender}${v.custom}`} v={v} id={id} onSaved={setSaved} />
        )}
      </div>
    </div>
  );
}
