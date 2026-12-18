import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Clock3,
  ExternalLink,
  Play,
  Snowflake,
  TriangleAlert,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { IosSegmented, IosSheet } from '../../../components';

const rules = {
  rice: {
    name: '米饭、炒饭',
    hours: 24,
    cooling: 1,
    note: '尽快分小份降温。',
    risk: '风险之一是蜡样芽孢杆菌。煮饭后仍可能有芽孢存活；存放不当产生的某些毒素，重新加热也去不掉。',
    source: 'https://www.food.gov.uk/print/pdf/node/4286#page=2',
  },
  cooked: {
    name: '熟菜、肉类、汤',
    hours: 48,
    cooling: 2,
    note: '尽快分装。环境超过 32°C 时，缩短到 1 小时内冷藏。',
    risk: '肉类、肉汁和大锅菜降温太慢时，产气荚膜梭菌等细菌可能增殖。闻着正常不代表可以吃。',
    source: 'https://www.food.gov.uk/safety-hygiene/cooking-your-food',
  },
} as const;

type Scenario = '' | 'overnight' | 'past' | 'chilled' | 'unknown';

const videos = [
  {
    title: '剩菜剩饭到底能不能吃？',
    publisher: '国家市场监督管理总局 · 科普视频',
    url: 'https://www.samr.gov.cn/zt/ndzt/2021n/splyyxkpzpzbpt/azzpjjhf/xfts/art/2023/art_f8a41e59a1ae46c0ae85cf2ffc9de2a2.html',
  },
  {
    title: '食品安全五大要点',
    publisher: '世界卫生组织 · 中文动画视频',
    url: 'https://www.youtube.com/watch?v=1lSSOP0-DXA',
  },
] as const;

export default function LeftoverSafety() {
  const [food, setFood] = useState<keyof typeof rules>('rice');
  const [scenario, setScenario] = useState<Scenario>('');
  const [storageOpen, setStorageOpen] = useState(false);
  const storageButton = useRef<HTMLButtonElement>(null);
  const closeStorage = () => {
    setStorageOpen(false);
    requestAnimationFrame(() => storageButton.current?.focus({ preventScroll: true }));
  };
  const rule = rules[food];
  const guidance = {
    '': '',
    overnight: '建议丢弃。室温放了一夜，不能靠再煮或微波加热补救。',
    past: `建议丢弃。已经超过这里建议的 ${rule.hours} 小时冷藏期限，不要靠试吃判断。`,
    chilled: '冷藏时限不是安全保证。还要确认做熟后及时冷藏、一直约 4°C 或更低。需要复热时一次热透，别反复加热。',
    unknown: '不清楚在室温放了多久，或冷藏条件无法确认时，建议丢弃，不要尝一口来判断。',
  }[scenario];
  return (
    <details className="rc-leftovers">
      <summary>
        <span className="rc-leftover-icon" aria-hidden="true">
          <Snowflake size={22} strokeWidth={1.75} />
        </span>
        <span className="rc-leftover-title">
          <b>剩菜剩饭提醒</b>
          <small>存放时间与食用建议</small>
        </span>
        <ChevronDown className="rc-leftover-chevron" size={18} aria-hidden="true" />
      </summary>
      <div className="rc-leftover-body">
        <IosSegmented<keyof typeof rules>
          ariaLabel="剩菜种类"
          value={food}
          options={(['rice', 'cooked'] as const).map((value) => ({ value, label: rules[value].name }))}
          onChange={(value) => {
            if (value === food) return;
            setFood(value);
            setScenario('');
          }}
        />
        <div className="rc-leftover-times">
          <div>
            <span>
              <Clock3 size={15} />
              {food === 'rice' ? '放入冷藏（建议）' : '放入冷藏（通常）'}
            </span>
            <strong>{rule.cooling}</strong> 小时内
          </div>
          <div>
            <span>
              <Snowflake size={15} />
              冷藏后建议吃完
            </span>
            <strong>{rule.hours}</strong> 小时内
          </div>
        </div>
        <p className="rc-leftover-note">
          {rule.note}
          {rule.risk}
        </p>
        <p className="rc-leftover-caution">
          <TriangleAlert size={17} aria-hidden="true" />
          室温放一夜，别再靠加热补救。
        </p>
        <h3>这份剩菜是怎么放的？</h3>
        <button
          ref={storageButton}
          type="button"
          aria-label="这份剩菜是怎么放的？"
          aria-haspopup="dialog"
          aria-expanded={storageOpen}
          className="rc-choice-trigger"
          onClick={() => setStorageOpen(true)}
        >
          {scenario === 'overnight'
            ? '室温放了一夜'
            : scenario === 'past'
              ? `已经冷藏超过 ${rule.hours} 小时`
              : scenario === 'chilled'
                ? `及时冷藏，未超过 ${rule.hours} 小时`
                : scenario === 'unknown'
                  ? '记不清时间或温度'
                  : '选择存放情况'}
          <ChevronsUpDown size={17} aria-hidden="true" />
        </button>
        {storageOpen && (
          <IosSheet className="rc-recipe-sheet" title="选择存放情况" onClose={closeStorage}>
            <div className="rc-sheet-options">
              {(
                [
                  ['overnight', '室温放了一夜'],
                  ['past', `已经冷藏超过 ${rule.hours} 小时`],
                  ['chilled', `及时冷藏，未超过 ${rule.hours} 小时`],
                  ['unknown', '记不清时间或温度'],
                ] as const
              ).map(([key, label]) => (
                <button
                  type="button"
                  aria-pressed={scenario === key}
                  key={key}
                  onClick={() => {
                    setScenario(key);
                    closeStorage();
                  }}
                >
                  {label}
                  {scenario === key && <Check size={18} />}
                </button>
              ))}
            </div>
          </IosSheet>
        )}
        <div
          aria-live="polite"
          className={guidance ? `rc-leftover-result${scenario === 'chilled' ? ' is-info' : ''}` : undefined}
        >
          {guidance}
        </div>
        <h3>相关视频</h3>
        <div className="rc-leftover-videos">
          {videos.map(({ title, publisher, url }) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer">
              <span className="rc-leftover-play">
                <Play size={15} fill="currentColor" aria-hidden="true" />
              </span>
              <span>
                <b>{title}</b>
                <small>{publisher}</small>
              </span>
              <ExternalLink size={15} aria-hidden="true" />
            </a>
          ))}
        </div>
        <details className="rc-leftover-sources">
          <summary>
            <BookOpen size={17} />
            参考资料
            <ChevronDown size={16} />
          </summary>
          <a href={rule.source} target="_blank" rel="noopener noreferrer">
            英国食品标准局保存建议
          </a>
          <a
            href="https://www.foodsafety.gov/food-poisoning/bacteria-and-viruses"
            target="_blank"
            rel="noopener noreferrer"
          >
            细菌与存放风险说明
          </a>
          <a
            href="https://www.foodsafety.gov/keep-food-safe/4-steps-to-food-safety"
            target="_blank"
            rel="noopener noreferrer"
          >
            冷藏与高温天气建议
          </a>
        </details>
      </div>
    </details>
  );
}
