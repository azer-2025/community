import { Download } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { BASE, downloadForm, type FormCell, getForm } from '../api';
import { rise } from '../parts';

/** 生成时临时填、不保存的几项（D-203） */
const EXTRA = ['身份证号', '开户银行', '银行卡号', '代办人姓名', '代办人电话'] as const;
const EXTRA_HINT: Record<string, string> = {
  身份证号: '18 位',
  开户银行: '如：农业银行',
  银行卡号: '补贴打到这张卡',
  代办人姓名: '本人去办不用填',
  代办人电话: '11 位手机号',
};

/** 申请表还没回来：固定的说明照常显示 + 一张表格（表名、左列项目名、右列填好的值） */
function FormSkeleton() {
  const rows: [string, string][] = [
    ['44%', '56%'],
    ['50%', '40%'],
    ['36%', '62%'],
    ['48%', '30%'],
    ['40%', '52%'],
  ];
  return (
    <Skeleton>
      <p className="po-lead">
        已用您授权的信息填好，<em>橙色</em>的格子要您自己补。没授权的信息可以先去
        <Link to={`${BASE}/consent`}>授权管理</Link>勾上。
      </p>
      <div className="po-doc">
        <Sk w="58%" h={17} r={6} style={{ margin: '0 auto 14px' }} />
        <table>
          <tbody>
            {rows.map(([a, b]) => (
              <tr key={a + b}>
                <th>
                  <Sk w="80%" h={12} r={4} style={{ margin: '3px 0' }} />
                </th>
                <td>
                  <Sk w={a} h={12} r={4} style={{ margin: '3px 0' }} />
                </td>
                <th>
                  <Sk w="70%" h={12} r={4} style={{ margin: '3px 0' }} />
                </th>
                <td>
                  <Sk w={b} h={12} r={4} style={{ margin: '3px 0' }} />
                </td>
              </tr>
            ))}
            <tr>
              <th>
                <Sk w="80%" h={12} r={4} style={{ margin: '3px 0' }} />
              </th>
              <td colSpan={3}>
                <Sk w="72%" h={12} r={4} style={{ margin: '3px 0' }} />
              </td>
            </tr>
          </tbody>
        </table>
        <Sk w="86%" h={11} r={4} style={{ marginTop: 12 }} />
      </div>
    </Skeleton>
  );
}

/** 协助填表（B4-39）：预览用授权信息填好的申请表，补几项临时信息，生成 Word 下载 */
export default function FormPage() {
  const { code = '' } = useParams();
  const toast = useToast();
  const [data, reload, error] = useLoad(() => getForm(code), [code]);
  const [extra, setExtra] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setExtra((x) => ({ ...x, [k]: v.trim() }));
  const value = (cell: FormCell) => {
    if (cell.label === '性别') return extra.性别 ?? '';
    if (cell.label.startsWith('代办人')) return [extra.代办人姓名, extra.代办人电话].filter(Boolean).join(' ');
    return (EXTRA as readonly string[]).includes(cell.label) ? (extra[cell.label] ?? '') : cell.value;
  };
  const go = () => {
    setBusy(true);
    downloadForm(code, extra).then(
      (name) => {
        setBusy(false);
        toast(`已生成「${name}」，打印后签字交到窗口`);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <div className="r-page bl-page po-page">
      <BillsHeader title="协助填表" />
      <div className="r-scroll po-scroll po-has-bar">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <FormSkeleton />
        ) : (
          <>
            <p className="po-lead po-in" style={rise(0)}>
              已用您授权的信息填好，<em>橙色</em>的格子要您自己补。没授权的信息可以先去
              <Link to={`${BASE}/consent`}>授权管理</Link>勾上。
            </p>
            <div className="po-doc po-in" style={rise(1)}>
              <h4>{data.form}</h4>
              <table>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.map((c) => c.label).join()}>
                      {row.map((cell) => {
                        const v = value(cell);
                        return [
                          <th key={`${cell.label}-k`}>{cell.label}</th>,
                          <td key={`${cell.label}-v`} colSpan={row.length === 1 ? 3 : 1} className={v ? '' : 'miss'}>
                            {v || '请本人填'}
                          </td>,
                        ];
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <small>{data.note}</small>
            </div>
            <div className="po-blk po-in" style={rise(2)}>
              <h3>生成前可以先补上</h3>
              <div className="po-opts">
                {['男', '女'].map((g) => (
                  <button type="button" key={g} className={extra.性别 === g ? 'on' : ''} onClick={() => set('性别', g)}>
                    {g}
                  </button>
                ))}
              </div>
              {EXTRA.map((k) => (
                <label key={k} className="po-input">
                  <span>{k}</span>
                  <input
                    inputMode={k === '开户银行' || k === '代办人姓名' ? 'text' : 'numeric'}
                    placeholder={EXTRA_HINT[k]}
                    value={extra[k] ?? ''}
                    onChange={(e) => set(k, e.target.value)}
                  />
                </label>
              ))}
              <p className="po-safe">
                <Emoji e="🛡️" size={17} />
                身份证号、银行卡号只用来生成这一份表，不保存、不记日志。
              </p>
            </div>
          </>
        )}
      </div>
      {data && (
        <div className="po-bar">
          <Button block loading={busy} onClick={go}>
            <Download size={18} />
            生成申请表（Word）
          </Button>
        </div>
      )}
    </div>
  );
}
