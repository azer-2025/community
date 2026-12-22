import { Calendar, Check, ChevronDown, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, ErrorState, IosSelectSheet, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { type FieldDef, getMeta, getProfile, type Profile, putField, revokeField } from '../api';
import { rise } from '../parts';

const NOW_YEAR = new Date().getFullYear();
const BIRTH_YEARS = Array.from({ length: 100 }, (_, i) => {
  const y = String(NOW_YEAR - i);
  return { value: y, label: `${y} 年` };
});
const BIRTH_MONTHS = Array.from({ length: 12 }, (_, i) => {
  const m = String(i + 1).padStart(2, '0');
  return { value: m, label: `${i + 1} 月` };
});

/** 每项的说明：用来比对哪类政策，让居民知道为什么要这一项 */
const WHY: Record<string, string> = {
  年龄: '高龄津贴、老年证、免费乘车这些看年龄',
  户籍: '大多数补贴要本市户籍',
  家里有老人: '赡养老人个税扣除看老人年龄',
  家里有孩子: '育儿补贴、婴幼儿个税扣除看孩子年龄',
  医保: '医保报销、参保资助看参保类型',
  养老保险: '技能补贴、灵活就业政策要看',
  身份: '低保、残疾、退役军人等专项政策',
  残疾等级: '残疾人两项补贴看等级',
  家庭人均月收入: '低保、低保边缘认定看收入区间',
  住房: '公积金提取、租房政策看住房情况',
  公积金: '公积金提取类政策要在缴',
  姓名: '只用来预填申请表',
  联系电话: '只用来预填申请表',
  住址: '只用来预填申请表',
};

/** 授权管理（B3-44）：一项一项勾选授权、改、撤回。撤回就删掉这一项，之后不再比对、不再填表、不再推送。 */
export default function Consent() {
  const [meta, , metaErr] = useLoad(getMeta);
  const [profile, setProfile] = useState<Profile>();
  const [error, setError] = useState('');
  const [params] = useSearchParams();
  const [open, setOpen] = useState(params.get('f') ?? '');
  useEffect(() => {
    getProfile().then(setProfile, (e: Error) => setError(e.message));
  }, []);
  if (metaErr || error) return <Shell>{<ErrorState message={metaErr || error} />}</Shell>;
  if (!meta || !profile)
    return (
      <Shell>
        <ConsentSkeleton />
      </Shell>
    );
  const items = new Map(profile.items.map((x) => [x.field, x]));
  const granted = profile.items.filter((x) => x.granted).length;
  const disabled = !(items.get('身份')?.value ?? '').includes('残疾');
  return (
    <Shell>
      <div className="po-intro po-in" style={rise(0)}>
        <span className="po-intro-ic" aria-hidden="true">
          <ShieldCheck size={20} strokeWidth={2.2} />
        </span>
        <div>
          <b>{granted ? `已授权 ${granted} 项` : '您来决定用哪些信息'}</b>
          <p>
            勾选的信息只用来比对政策、预填申请表，不给物业和网格员看明细。随时可以撤回，撤回就删掉，之后不再比对。身份证号、银行卡号不在这里收。
          </p>
        </div>
      </div>
      <div className="po-fields">
        {meta.fields.map((f, i) =>
          f.name === '残疾等级' && disabled && !items.get(f.name)?.granted ? null : (
            <FieldRow
              key={f.name}
              f={f}
              i={i + 1}
              none={meta.none}
              item={items.get(f.name)}
              hint={profile.hints[f.name]}
              open={open === f.name}
              onToggle={() => setOpen((v) => (v === f.name ? '' : f.name))}
              onSaved={(p) => {
                setProfile(p);
                setOpen('');
              }}
            />
          ),
        )}
      </div>
      <p className="po-foot-note">不清楚的可以选「不清楚」，这一项比对时算缺信息，不会把您筛掉。</p>
    </Shell>
  );
}

/** 授权项还没回来：说明卡（锁图标、已授权几项、固定说明）+ 一列授权项（勾选框、名称、为什么要这一项、展开箭头） */
function ConsentSkeleton() {
  return (
    <Skeleton>
      <div className="po-intro">
        <span className="po-intro-ic" aria-hidden="true">
          <ShieldCheck size={20} strokeWidth={2.2} />
        </span>
        <div>
          <Sk w={110} h={17} r={6} style={{ margin: '3px 0 7px' }} />
          <p>
            勾选的信息只用来比对政策、预填申请表，不给物业和网格员看明细。随时可以撤回，撤回就删掉，之后不再比对。身份证号、银行卡号不在这里收。
          </p>
        </div>
      </div>
      <div className="po-fields">
        {[
          ['14%', '62%'],
          ['14%', '42%'],
          ['30%', '58%'],
          ['30%', '66%'],
          ['14%', '54%'],
          ['24%', '50%'],
          ['14%', '48%'],
        ].map(([name, why], k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
          <div key={k} className="po-field">
            <div className="po-field-h">
              <Sk w={24} h={24} r={8} />
              <span className="po-field-t">
                <Sk w={name} h={17} r={6} style={{ margin: '3px 0 6px' }} />
                <Sk w={why} h={13} r={5} style={{ margin: '2px 0' }} />
              </span>
              <ChevronDown size={18} className="po-chev" />
            </div>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="r-page bl-page po-page">
      <BillsHeader title="授权管理" />
      <div className="r-scroll po-scroll">{children}</div>
    </div>
  );
}

function FieldRow({
  f,
  i,
  none,
  item,
  hint,
  open,
  onToggle,
  onSaved,
}: {
  f: FieldDef;
  i: number;
  none: string;
  item: Profile['items'][number] | undefined;
  hint?: string;
  open: boolean;
  onToggle: () => void;
  onSaved: (p: Profile) => void;
}) {
  const toast = useToast();
  const [value, setValue] = useState(item?.value ?? '');
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(item?.value ?? ''), [item?.value]);
  const granted = !!item?.granted;
  const run = (job: Promise<Profile>, ok: string) => {
    setBusy(true);
    job.then(
      (p) => {
        setBusy(false);
        toast(ok);
        onSaved(p);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className={`po-field po-in${open ? ' open' : ''}`} style={rise(i)}>
      <button type="button" className="po-field-h" onClick={onToggle} aria-expanded={open}>
        <i className={`po-check${granted ? ' on' : ''}`}>{granted && <Check size={14} strokeWidth={3} />}</i>
        <span className="po-field-t">
          <b>{f.name}</b>
          <small>{granted ? display(f, item?.value ?? '') : WHY[f.name]}</small>
        </span>
        <ChevronDown size={18} className="po-chev" />
      </button>
      <div className={`ap-acc${open ? ' is-open' : ''}`} inert={!open}>
        <div className="ap-acc-in">
          <div className="po-field-b">
            {hint && <p className="po-hint">{f.kind === '档案' ? `会填：${hint}` : hint}</p>}
            <Editor f={f} none={none} value={value} onChange={setValue} />
            <div className="po-field-act">
              {granted && (
                <Button kind="ghost" disabled={busy} onClick={() => run(revokeField(f.name), `已撤回「${f.name}」`)}>
                  撤回
                </Button>
              )}
              <Button
                loading={busy}
                disabled={f.kind !== '档案' && !value}
                onClick={() => run(putField(f.name, value), granted ? '改好了' : `已授权「${f.name}」`)}
              >
                {granted ? '保存' : '同意使用'}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function display(f: FieldDef, v: string) {
  if (f.kind === '生日') return `${v.slice(0, 4)} 年 ${Number(v.slice(5))} 月出生`;
  if (f.name === '家里有老人') return v === '无' ? '家里没有老人' : `老人 ${v} 周岁`;
  if (f.name === '家里有孩子') return v === '无' ? '没有未成年孩子' : `孩子 ${v} 周岁`;
  if (f.kind === '档案') return '已授权，填表时用档案里的';
  return v;
}

function Editor({
  f,
  none,
  value,
  onChange,
}: {
  f: FieldDef;
  none: string;
  value: string;
  onChange: (v: string) => void;
}) {
  if (f.kind === '档案') return <p className="po-sub">取绑定的居民档案，不用另外填。</p>;
  if (f.kind === '生日') {
    const [curYear = '', curMonth = ''] = value ? value.split('-') : [];
    return (
      <div className="po-ym-row" aria-label="选择出生年月">
        <span className="po-ym-label">
          <Calendar size={15} strokeWidth={2} aria-hidden="true" />
          出生年月
        </span>
        <div className="po-ym-pickers">
          <IosSelectSheet
            title="选择出生年份"
            placeholder="年份"
            value={curYear}
            options={BIRTH_YEARS}
            onChange={(y) => onChange(`${y}-${curMonth || '01'}`)}
            className="po-ym-sel"
          />
          <IosSelectSheet
            title="选择出生月份"
            placeholder="月份"
            value={curMonth}
            options={BIRTH_MONTHS}
            onChange={(m) => onChange(`${curYear || String(NOW_YEAR - 35)}-${m}`)}
            className="po-ym-sel"
          />
        </div>
      </div>
    );
  }
  if (f.kind === '单选')
    return (
      <div className="po-opts">
        {f.options.map((o) => (
          <button type="button" key={o} className={value === o ? 'on' : ''} onClick={() => onChange(o)}>
            {o}
          </button>
        ))}
      </div>
    );
  if (f.kind === '多选') {
    const picked = value && value !== none ? value.split('、') : [];
    const toggle = (o: string) => {
      const next = picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o];
      onChange(next.length ? next.join('、') : '');
    };
    return (
      <div className="po-opts">
        {f.options.map((o) => (
          <button type="button" key={o} className={picked.includes(o) ? 'on' : ''} onClick={() => toggle(o)}>
            {o}
          </button>
        ))}
        <button type="button" className={value === none ? 'on' : ''} onClick={() => onChange(none)}>
          都没有
        </button>
      </div>
    );
  }
  // 数字：家里有老人（最大年龄）、家里有孩子（几个年龄）
  const kids = f.name === '家里有孩子';
  return (
    <div>
      <label className="po-input">
        <span>{kids ? '孩子几岁' : '老人几岁'}</span>
        <input
          inputMode={kids ? 'text' : 'numeric'}
          placeholder={kids ? '如 2、7（几个孩子用顿号隔开）' : '同住人里最大的年龄'}
          value={value === none ? '' : value}
          onChange={(e) => onChange(e.target.value.replace(/[,，\s]+/g, '、'))}
        />
      </label>
      <div className="po-opts">
        <button type="button" className={value === none ? 'on' : ''} onClick={() => onChange(none)}>
          {kids ? '没有未成年孩子' : '家里没有老人'}
        </button>
      </div>
    </div>
  );
}
