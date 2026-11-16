import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, NavBar, useToast } from '../../../components';
import { BASE, type ImportResult, importCsv } from '../api';

const SOURCE = { wechat: '微信账单', alipay: '支付宝账单', csv: '账单' };

/** 导入微信 / 支付宝导出的账单 CSV：支出、收入记进账本，同一笔不会记两次。 */
export default function Import() {
  const navigate = useNavigate();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult>();

  const pick = (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    importCsv(file)
      .then(setResult)
      .catch((e: Error) => toast(e.message, 'err'))
      .finally(() => setBusy(false));
  };

  return (
    <div className="r-page lg-page">
      <NavBar title="导入账单" />
      <div className="r-scroll lg-scroll">
        {result && (
          <div className="r-card">
            <div className="lg-card-title">{SOURCE[result.source]}导入好了</div>
            <div className="lg-result">
              <div>
                <b>{result.added}</b>
                <small>记进账本</small>
              </div>
              <div>
                <b>{result.skipped}</b>
                <small>跳过</small>
              </div>
              <div>
                <b>{result.failed}</b>
                <small>没看懂</small>
              </div>
            </div>
            <p className="lg-muted" style={{ marginTop: 12 }}>
              跳过的是已经导过的、退款的、不计收支的（转账给自己、理财收益）。
            </p>
            {result.problems.length > 0 && (
              <ul className="lg-problems">
                {result.problems.map((p) => (
                  <li key={p.line}>
                    第 {p.line} 行：{p.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="r-card">
          <div className="lg-card-title">微信账单怎么导出</div>
          <ol className="lg-steps" style={{ margin: 0 }}>
            <li>微信「我」→「服务」→「钱包」→「账单」→ 右上角「…」→「下载账单」</li>
            <li>选「用于个人对账」，选好时间，发到邮箱</li>
            <li>邮件里的压缩包解开，是一个 CSV 文件</li>
          </ol>
        </div>
        <div className="r-card">
          <div className="lg-card-title">支付宝账单怎么导出</div>
          <ol className="lg-steps" style={{ margin: 0 }}>
            <li>支付宝「我的」→「账单」→ 右上角「…」→「开具交易流水证明」</li>
            <li>选「用于个人对账」，发到邮箱，解开压缩包是 CSV 文件</li>
          </ol>
        </div>
        <p className="lg-muted" style={{ margin: '12px 20px' }}>
          只导入支出和收入，账本同户家人都能看到。文件不超过 2 MB，可以按月分开导出。
        </p>
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <div className="lg-actions">
        {result && (
          <Button kind="ghost" onClick={() => navigate(BASE, { replace: true })}>
            看账本
          </Button>
        )}
        <Button loading={busy} onClick={() => input.current?.click()}>
          <FileUp size={20} />
          {busy ? '正在导入…' : '选择 CSV 文件'}
        </Button>
      </div>
    </div>
  );
}
