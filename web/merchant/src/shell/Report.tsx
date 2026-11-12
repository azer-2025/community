import { Copy, Share } from 'lucide-react';
import { useState } from 'react';
import { useHome } from './home';
import { SubPage } from './Layout';
import { dailyReport, weeklyReport } from './reportText';
import { useToast } from './ui';

/** 经营报告：AI 店长写的日报、周报（按周边好店的订单套模板，reportText.ts），一键复制发给合伙人 */
export function Report({ back }: { back: () => void }) {
  const { shop, board, boardError } = useHome();
  const toast = useToast();
  const [kind, setKind] = useState<'day' | 'week'>('day');
  const text = board ? (kind === 'day' ? dailyReport(shop, board) : weeklyReport(shop, board)) : '';
  const copy = () =>
    navigator.clipboard?.writeText(text).then(
      () => toast('已复制'),
      () => toast('这个浏览器不让复制'),
    );
  return (
    <SubPage title="经营报告" back={back}>
      <div className="dm-seg">
        <button className={kind === 'day' ? 'on' : ''} onClick={() => setKind('day')}>
          今日日报
        </button>
        <button className={kind === 'week' ? 'on' : ''} onClick={() => setKind('week')}>
          近 7 天周报
        </button>
      </div>
      <p className="mc-note">AI 店长按接单数据写的（演示数据）；导入收银流水后改按真实数据写</p>
      <div className="dm-card mc-card mc-report-card">
        {board ? (
          <pre className="mc-report">{text}</pre>
        ) : boardError ? (
          <div className="dm-banner">订单没读出来：{boardError}</div>
        ) : (
          <i className="sk mc-ord-sk" />
        )}
        <div className="dm-two">
          <button className="dm-btn dm-btn-l" onClick={copy} disabled={!board}>
            <Copy size={15} />
            复制
          </button>
          <button className="dm-btn" onClick={() => toast('演示版：发给合伙人还没接入')} disabled={!board}>
            <Share size={15} />
            发给合伙人
          </button>
        </div>
      </div>
    </SubPage>
  );
}
