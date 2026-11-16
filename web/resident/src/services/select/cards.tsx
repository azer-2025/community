import { Check, ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, Sk, SkText } from '../../components';
import { BASE, type Group } from './api';
import { Bar, leftText, yuan } from './parts';

const GROUP_TONE = { open: 'orange', formed: 'green', failed: 'gray' } as const;

/** 接龙卡：emoji 方块、标题、谁发起；人数进度条；前三个接龙的人像微信群接龙那样 1. 2. 3. 排着 */
export function GroupCard({ g, i = 0 }: { g: Group; i?: number }) {
  const pct = (g.people / g.target) * 100;
  return (
    <Link
      to={`${BASE}/group/${g.id}`}
      className={`sl-card sl-gc${g.closed ? ' closed' : ''}`}
      style={{ '--i': Math.min(i, 8) } as CSSProperties}
    >
      <div className="sl-gc-top">
        <Emoji e={g.emoji} size={28} tile={52} color="#ff8a3d" />
        <div className="sl-gc-tx">
          <h3>{g.title}</h3>
          <p>
            {g.starter_me ? '我' : g.starter.name}
            {g.starter.building && !g.starter_me ? ` · ${g.starter.building}` : ''} 发起
          </p>
        </div>
        <b className="sl-gc-price">
          {yuan(g.price)}
          <small>/{g.unit}</small>
        </b>
      </div>
      <div className="sl-gc-prog">
        <Bar p={pct} color={g.status === 'failed' ? '#aeaeb2' : g.status === 'formed' ? '#34c759' : '#ff8a3d'} />
        <span>
          <b>{g.people}</b>/{g.target} 人
        </span>
      </div>
      <ol className="sl-gc-lines">
        {g.joins.map((j) => (
          <li key={j.no} className={j.mine ? 'me' : ''}>
            {j.no}. {j.name}
            {j.building && <em>（{j.building}）</em>} {j.qty} {g.unit}
          </li>
        ))}
        {g.people > g.joins.length && <li className="more">…还有 {g.people - g.joins.length} 位邻居</li>}
      </ol>
      <div className="sl-gc-foot">
        <span className={`sl-tag ${GROUP_TONE[g.status]}`}>{g.status_text}</span>
        <span className="sl-gc-left">{g.closed ? '已截止' : leftText(g.deadline)}</span>
        {g.my_qty > 0 ? (
          <span className="sl-gc-mine">
            <Check size={13} strokeWidth={3} />
            我接了 {g.my_qty} {g.unit}
          </span>
        ) : (
          !g.closed && (
            <span className="sl-gc-go">
              去接龙
              <ChevronRight size={15} strokeWidth={2.2} />
            </span>
          )
        )}
      </div>
    </Link>
  );
}

/** 接龙卡的骨架：和 .sl-gc 同一个外框 */
export function GroupCardSk() {
  return (
    <div className="sl-card sl-gc">
      <div className="sl-gc-top">
        <Sk w={52} h={52} r={17} />
        <span className="sl-gc-tx">
          <SkText widths={['78%', '40%']} size={14} gap={8} />
        </span>
        <Sk w={52} h={20} r={6} />
      </div>
      <div className="sl-gc-prog">
        <Sk w="100%" h={8} />
      </div>
      <SkText widths={['56%', '48%', '52%']} size={12} gap={8} />
    </div>
  );
}
