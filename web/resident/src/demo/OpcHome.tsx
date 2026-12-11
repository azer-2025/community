import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bookmark,
  BookOpenCheck,
  CalendarDays,
  Check,
  Flame,
  Layers3,
  Lightbulb,
  MessageCircle,
  Sparkles,
  Target,
  WandSparkles,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './opc-home.css';

type PillarId = 'academy' | 'events' | 'community' | 'projects' | 'career';
type DemoKind = 'idea' | 'learn' | 'event' | 'template' | 'project' | 'career';

interface Pillar {
  id: PillarId;
  tab: string;
  label: string;
  summary: string;
}

interface DemoEntry {
  id: string;
  eyebrow: string;
  title: string;
  description: string;
  meta: string;
  action: string;
  activeAction: string;
  kind: DemoKind;
}

interface DemoPanel {
  entry?: DemoEntry;
  title: string;
  description: string;
  kind: DemoKind;
}

const PILLARS: Pillar[] = [
  { id: 'academy', tab: '培训', label: '培训认证', summary: 'AI 通识 · Agent 实战' },
  { id: 'events', tab: '活动', label: '主题活动', summary: '沙龙 · Hackathon' },
  { id: 'community', tab: '共创', label: '开发者社区', summary: '模板 · 知识 · 共创' },
  { id: 'projects', tab: '实训', label: '项目实训', summary: 'AIGC · 企业 Agent' },
  { id: 'career', tab: '创业', label: '就业创业', summary: 'AI 岗位 · 工作室' },
];

const QUICK_ACTIONS = [
  {
    id: 'quick-idea',
    label: 'AI 选题',
    icon: Lightbulb,
    title: 'AI 选题工作台',
    description: '让演示版 AI 帮你把一个模糊想法整理成可以验证的选题。',
    kind: 'idea' as const,
  },
  {
    id: 'quick-agent',
    label: 'Agent 蓝图',
    icon: Layers3,
    title: 'Agent 蓝图工作台',
    description: '体验如何拆解任务、编排模型，并设计人工检查点。',
    kind: 'project' as const,
  },
  {
    id: 'quick-create',
    label: 'AIGC 工坊',
    icon: WandSparkles,
    title: 'AIGC 创作工坊',
    description: '从创意到分镜与提示词，预览一人 AI 工作室的创作流程。',
    kind: 'career' as const,
  },
  {
    id: 'quick-review',
    label: '作品评审',
    icon: BadgeCheck,
    title: 'AI 作品评审台',
    description: '查看一份模拟作品从准确性、来源和交付结果三个方向接受评审。',
    kind: 'learn' as const,
  },
];

const MOCK_DATA: Record<PillarId, { headline: string; note: string; stat: string; entries: DemoEntry[] }> = {
  academy: {
    headline: 'AI 能力成长',
    note: '从理解模型到交付 Agent 作品',
    stat: '作品导向',
    entries: [
      {
        id: 'academy-opc',
        eyebrow: 'AI 通识与 OPC 方法论',
        title: '把一个想法整理成 AI 工作流',
        description: '练习拆解任务、选择模型、设计人工检查点，完成一份可复用的流程图。',
        meta: '4 个练习 · 作品评审',
        action: '开始体验',
        activeAction: '已加入学习',
        kind: 'learn',
      },
      {
        id: 'academy-agent',
        eyebrow: '智能体与 AIGC 工具实战',
        title: '做一个能回答产品问题的 Agent',
        description: '从知识整理、提示词编排到结果评测，建立作品集里的第一个智能体案例。',
        meta: '入门实战 · 2 小时',
        action: '查看实战',
        activeAction: '已加入学习',
        kind: 'learn',
      },
    ],
  },
  events: {
    headline: 'AI 创作者活动',
    note: '和独立创作者一起交流、共创和展示',
    stat: '本月精选',
    entries: [
      {
        id: 'event-salon',
        eyebrow: '12 月 14 日 · 线上',
        title: 'OPC 月度 AI 沙龙',
        description: '分享如何用 AI 把一个小想法做成可演示的产品原型。',
        meta: '线上交流 · 42 人报名',
        action: '查看活动',
        activeAction: '已加入活动',
        kind: 'event',
      },
      {
        id: 'event-hackathon',
        eyebrow: '12 月 20 日 · 创作挑战',
        title: 'AI 创作马拉松：24 小时做出 Demo',
        description: '围绕一个真实创作场景，完成 AI 作品、演示视频和复盘记录。',
        meta: '组队挑战 · 12 支队伍',
        action: '查看活动方案',
        activeAction: '方案已打开',
        kind: 'event',
      },
    ],
  },
  community: {
    headline: 'AI 开发者共创',
    note: '复用 Agent 模板，把经验沉淀成公共作品',
    stat: '开放共创',
    entries: [
      {
        id: 'template-script',
        eyebrow: 'Agent 模板 · 内容创作',
        title: '短视频脚本共创 Agent',
        description: '输入受众、主题和时长，生成脚本初稿、镜头清单与事实核对项。',
        meta: '开源模板 · 126 次复用',
        action: '收藏模板',
        activeAction: '已收藏',
        kind: 'template',
      },
      {
        id: 'template-eval',
        eyebrow: '知识库 · 模型评测',
        title: '中文 Agent 质量评测清单',
        description: '用可复现的问题集检查准确性、引用来源和拒答边界。',
        meta: '社区共创 · 本周更新',
        action: '加入共创',
        activeAction: '已加入共创',
        kind: 'template',
      },
    ],
  },
  projects: {
    headline: 'AI 项目实训',
    note: '用真实交付标准练习，留下可展示的作品',
    stat: '正在招募',
    entries: [
      {
        id: 'project-aigc',
        eyebrow: 'AIGC 短剧 / 口播 / 广告',
        title: '为虚构饮品品牌制作 AI 短片',
        description: '完成创意提案、分镜、图像与视频素材，并提交一版可评审 Demo。',
        meta: '3 人协作 · 项目周期 5 天',
        action: '查看任务书',
        activeAction: '已加入项目',
        kind: 'project',
      },
      {
        id: 'project-fde',
        eyebrow: 'FDE 企业数字化改造',
        title: '搭建企业内部知识问答 Agent',
        description: '从业务访谈、资料清洗、检索方案到评测报告，走完一轮完整实训。',
        meta: 'RAG 实训 · 招募 2 位伙伴',
        action: '查看项目任务',
        activeAction: '项目任务已打开',
        kind: 'project',
      },
    ],
  },
  career: {
    headline: 'AI 职业与创业',
    note: '让作品集成为能力证明，从小型 AI 服务开始验证',
    stat: '发现机会',
    entries: [
      {
        id: 'career-portfolio',
        eyebrow: 'AI 岗位 · 作品集辅导',
        title: '把项目 Demo 整理成作品集',
        description: '围绕问题、方案、AI 使用方式和结果证据，整理一页项目案例。',
        meta: '作品集诊所 · 开放辅导',
        action: '生成案例提纲',
        activeAction: '案例提纲已准备',
        kind: 'career',
      },
      {
        id: 'career-studio',
        eyebrow: '一人 AI 工作室',
        title: '设计一项可验证的 AI 创作服务',
        description: '从目标客户和交付边界出发，设计小规模试做与作品展示计划。',
        meta: 'AI 工作室 · 本周开放',
        action: '生成启动草案',
        activeAction: '启动草案已准备',
        kind: 'career',
      },
    ],
  },
};

const MOCK_COUNTS = [
  { value: '328', label: 'AI 创作者' },
  { value: '18', label: '共创模板' },
  { value: '07', label: '开放实训' },
];

const PILLAR_ICON: Record<DemoKind, typeof Sparkles> = {
  idea: Lightbulb,
  learn: BookOpenCheck,
  event: CalendarDays,
  template: Bookmark,
  project: Layers3,
  career: Target,
};

/** OPC 只展示 AI 创作者成长、共创、实训与创业的模拟体验，不调用后端业务或真实模型。 */
export function Opc() {
  const [active, setActive] = useState<PillarId>('projects');
  const [interacted, setInteracted] = useState<string[]>([]);
  const [panel, setPanel] = useState<DemoPanel | null>(null);
  const [notice, setNotice] = useState('');
  const [noticeKey, setNoticeKey] = useState(0);

  useEffect(() => {
    if (!notice) return;
    void noticeKey; // 同一句反馈连续出现时重新开始展示时长。
    const timer = window.setTimeout(() => setNotice(''), 2200);
    return () => window.clearTimeout(timer);
  }, [notice, noticeKey]);

  const selected = MOCK_DATA[active];
  const currentPillar = PILLARS.find((pillar) => pillar.id === active) ?? PILLARS[0];
  const announce = (message: string) => {
    setNotice(message);
    setNoticeKey((value) => value + 1);
  };

  const interact = (entry: DemoEntry) => {
    setPanel({ title: entry.title, description: entry.description, kind: entry.kind, entry });
  };
  const toggleParticipation = (entry: DemoEntry) => {
    const done = interacted.includes(entry.id);
    setInteracted((items) => (done ? items.filter((id) => id !== entry.id) : [...items, entry.id]));
    announce(done ? '已取消本次模拟参与' : '已保存到本页演示工作台');
  };

  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll opc-home">
        <header className="opc-home-top">
          <nav className="opc-home-tabs" aria-label="OPC AI 板块">
            {PILLARS.map((pillar) => (
              <button
                key={pillar.id}
                type="button"
                className={active === pillar.id ? 'on' : ''}
                aria-current={active === pillar.id}
                onClick={() => setActive(pillar.id)}
              >
                {pillar.tab}
              </button>
            ))}
          </nav>
          <button
            type="button"
            className="opc-home-workbench"
            aria-label="打开我的演示工作台"
            onClick={() =>
              setPanel({
                title: '我的演示工作台',
                description: '这里收集你在 OPC 页面加入的学习、活动、模板和项目。全部为本地模拟状态。',
                kind: 'template',
              })
            }
          >
            <Bookmark size={20} />
            {interacted.length > 0 && <em>{interacted.length}</em>}
          </button>
        </header>

        <nav className="opc-home-quick" aria-label="AI 快捷工作台">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <button
                key={action.id}
                type="button"
                onClick={() =>
                  setPanel({
                    title: action.title,
                    description: action.description,
                    kind: action.kind,
                  })
                }
              >
                <Icon size={17} />
                <span>{action.label}</span>
              </button>
            );
          })}
        </nav>

        <section className="opc-home-notice">
          <span className="opc-home-notice-icon">
            <Sparkles size={18} />
          </span>
          <div>
            <small>OPC AI 共创台 · 演示数据</small>
            <b>把灵感交给 AI，做成可以展示的作品</b>
            <span>{MOCK_COUNTS.map((count) => `${count.value} ${count.label}`).join(' · ')}</span>
          </div>
          <button
            type="button"
            aria-label="开始 AI 项目"
            onClick={() =>
              setPanel({
                title: 'AI 项目共创工坊',
                description: '输入一个你想解决的问题，体验版会生成一份模拟项目提案。',
                kind: 'idea',
              })
            }
          >
            <ArrowRight size={18} />
          </button>
        </section>

        <section className="opc-home-board">
          <div className="opc-home-section-h">
            <div>
              <small>AI OPC · {currentPillar.label}</small>
              <h2>{selected.headline}</h2>
              <p>{selected.note}</p>
            </div>
            <span className="opc-home-item-count">{selected.stat}</span>
          </div>
          <div className="opc-home-entry-list">
            {selected.entries.map((entry) => {
              const Icon = PILLAR_ICON[entry.kind];
              const done = interacted.includes(entry.id);
              return (
                <article className={`opc-home-entry ${entry.kind}`} key={entry.id}>
                  <div className="opc-home-entry-icon">
                    <Icon size={19} />
                  </div>
                  <div className="opc-home-entry-main">
                    <small>{entry.eyebrow}</small>
                    <h3>{entry.title}</h3>
                    <p>{entry.description}</p>
                    <div className="opc-home-entry-foot">
                      <span>{entry.meta}</span>
                      <button type="button" className={done ? 'done' : ''} onClick={() => interact(entry)}>
                        {done ? <Check size={15} /> : null}
                        {done ? entry.activeAction : entry.action}
                        {done ? null : <ArrowUpRight size={15} />}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        <section className="opc-home-signal">
          <div className="opc-home-signal-icon">
            <Flame size={19} />
          </div>
          <div>
            <small>本周共创热度</small>
            <b>Agent 模板共创正在进行</b>
            <span>16 位创作者正在共创 · 本页数据均为演示</span>
          </div>
          <MessageCircle size={17} />
        </section>

        <p className="opc-home-foot">页面内容、活动、人数和项目均为模拟数据，操作仅在本页面生效</p>
      </div>
      {panel && (
        <OpcDemoPanel
          key={panel.entry?.id ?? panel.kind}
          panel={panel}
          joined={!!panel.entry && interacted.includes(panel.entry.id)}
          onToggle={() => panel.entry && toggleParticipation(panel.entry)}
          onClose={() => setPanel(null)}
        />
      )}
      {notice && (
        <div className="opc-home-toast" role="status" key={noticeKey}>
          <Check size={15} />
          {notice}
        </div>
      )}
    </div>
  );
}

const DETAIL_CONTENT: Record<
  DemoKind,
  { subtitle: string; chips: string[]; items: string[]; result: string; cta: string }
> = {
  idea: {
    subtitle: '从灵感到可交付的 AI 原型',
    chips: ['Agent 编排', 'AIGC 创作', '一人工作室'],
    items: ['明确一个目标用户和使用场景', '设计模型、知识库与人工复核的协作方式', '做出能演示、能评测的小版本'],
    result:
      '项目方向：播客选题研究 Agent\n\n目标用户\n独立播客主理人，每周整理一期选题。\n\nAI 协作方案\n资料检索 → 信息摘要 → 观点对照 → 提纲初稿，由创作者确认事实与引用。\n\n首版交付\n一份选题简报、一个工作流模板和一组评测问题。先用 5 个历史选题验证效果。',
    cta: '存入我的项目',
  },
  learn: {
    subtitle: '学习、练习、作品评审',
    chips: ['提示词设计', '模型基础', '作品认证'],
    items: [
      '理解任务拆解与模型能力边界',
      '动手制作一个知识问答 Agent，附引用与拒答示例',
      '提交提示词、工作流和评测记录，体验作品评审',
    ],
    result:
      'AI 学习教练 · 示例建议\n\n练习目标\n围绕一个虚构产品，整理 10 条产品资料和 5 个常见问题。\n\n作品任务\n设计一个带来源引用的问答 Agent。对资料中没有的信息明确回答“不确定”。\n\n评审重点\n回答准确、有来源、不编造。作品集附上成功与失败案例。\n\n本页认证仅为展示，不颁发正式证书。',
    cta: '加入我的学习',
  },
  event: {
    subtitle: '创作者见面，让好想法遇到新伙伴',
    chips: ['线上共创', 'Agent / AIGC', 'Demo 展示'],
    items: [
      '19:30 · 创作者分享：从灵感到 AI 原型',
      '20:00 · 小组共创：组成内容、开发与设计小队',
      '20:45 · Demo 展示与开放交流',
    ],
    result:
      'AI 活动助手 · 示例准备卡\n\n你的自我介绍\n我正在探索 AI 内容与 Agent 应用，希望找到一位擅长视觉设计或工作流编排的伙伴。\n\n带上这些素材\n一个想解决的问题、一张原型截图，以及一段不超过 90 秒的介绍。\n\n共创目标\n和伙伴约定一个小任务，活动结束时展示可运行的 Demo。',
    cta: '模拟报名',
  },
  template: {
    subtitle: '把创作经验沉淀成可复用的资产',
    chips: ['提示词模板', '质量评测', '开放共创'],
    items: [
      '输入：目标受众、素材、长度和内容限制',
      '工作流：需求梳理 → 草稿生成 → 事实检查 → 人工确认',
      '输出：脚本或评测记录，可复制修改后复用',
    ],
    result:
      '角色\n你是一名 AI 内容编辑。只基于我提供的资料起草，不补造数据。\n\n输入\n主题：[填写主题]\n受众：[填写人群]\n长度：[填写时长或字数]\n资料：[粘贴已核实的内容]\n\n任务\n先检查资料是否完整，再输出内容草稿、引用来源和待确认事项。\n\n人工验收\n检查事实、版权、表达风格与发布场景。',
    cta: '收藏到模板库',
  },
  project: {
    subtitle: '命题、作品、评测，一次完整 AI 实训',
    chips: ['导师陪跑', '作品交付', '协作实训'],
    items: [
      '任务书：明确虚构品牌 / 企业的目标与素材边界',
      '交付物：AI 工作流、可演示作品及复盘说明',
      '验收标准：原创素材、内容一致性、引用与质量评测',
    ],
    result:
      'AI 项目导师 · 示例任务拆解\n\n创意与素材\n为虚构品牌“云屿”制作一支 15 秒 AI 广告：先定故事，再画分镜，最后整理视频生成提示词。\n\n协作分工\n创意策划负责脚本，AIGC 创作者负责视觉一致性，项目负责人检查版权和成片。\n\n交付清单\n创意稿、分镜图、提示词记录、样片和复盘。所有素材与项目均为演示。',
    cta: '领取模拟项目',
  },
  career: {
    subtitle: '用 AI 能力构建可持续的一人工作室',
    chips: ['作品集', 'AI 数字服务', '商业验证'],
    items: [
      '定位：选择一类客户和一个可量化的 AI 服务场景',
      '作品集：展示需求、AI 方案、交付物和评测结果',
      '验证：先做小型试点，再讨论报价与合作边界',
    ],
    result:
      'AI 创业顾问 · 示例启动草案\n\n服务定位\n为独立品牌提供 AI 内容策划与视觉草稿服务。\n\n首份作品\n制作一套虚构品牌内容包：创意文案、视觉风格板、分镜与提示词。\n\n交付边界\n确认原创和商用授权，明确修改轮次与交付格式，不承诺曝光或收益。\n\n验证方式\n展示作品、收集反馈、记录交付耗时。该示例不代表真实订单或岗位。',
    cta: '保存创业草案',
  },
};

function OpcDemoPanel({
  panel,
  joined,
  onToggle,
  onClose,
}: {
  panel: DemoPanel;
  joined: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const resultNode = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState('');
  const [closing, setClosing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const detail = DETAIL_CONTENT[panel.kind];

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      window.clearTimeout(timer.current);
    };
  }, []);
  useEffect(() => {
    if (!closing) return;
    const closeTimer = window.setTimeout(onClose, 280);
    return () => window.clearTimeout(closeTimer);
  }, [closing, onClose]);
  useEffect(() => {
    if (result) resultNode.current?.scrollIntoView({ block: 'nearest' });
  }, [result]);

  const generate = () => {
    if (generating) return;
    setGenerating(true);
    setCopied(false);
    timer.current = window.setTimeout(() => {
      const content =
        panel.entry?.id === 'project-fde'
          ? 'AI 项目导师 · 示例任务拆解\n\n知识准备\n整理虚构企业“星桥”的产品手册，标注来源和更新时间。\n\nAgent 工作流\n文档清洗 → 分段检索 → 基于来源回答 → 人工复核。\n\n验收方案\n准备 20 个问答样例，评测引用准确性、未知问题拒答与资料隔离。\n\n交付清单\n知识库样例、检索配置、对话 Demo、评测报告。'
          : detail.result;
      setResult(`${draft.trim() ? `你的想法：${draft.trim()}\n\n` : ''}${content}`);
      setGenerating(false);
    }, 600);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      className={`opc-demo-sheet${closing ? ' closing' : ''}`}
      aria-label={panel.title}
      onCancel={(event) => {
        event.preventDefault();
        setClosing(true);
      }}
    >
      <header className="opc-demo-sheet-head">
        <div className="opc-demo-grab" />
        <span>
          <Sparkles size={17} />
        </span>
        <div>
          <small>OPC AI · 演示体验</small>
          <h2>{panel.title}</h2>
        </div>
        <button type="button" aria-label="关闭演示面板" onClick={() => setClosing(true)}>
          <X size={19} />
        </button>
      </header>
      <div className="opc-demo-sheet-body">
        <p>{panel.description}</p>
        <div className="opc-demo-chips">
          {detail.chips.map((chip) => (
            <span key={chip}>{chip}</span>
          ))}
        </div>
        <section className="opc-demo-outline">
          <h3>{detail.subtitle}</h3>
          <ul>
            {detail.items.map((item) => (
              <li key={item}>
                <Check size={15} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
        <label htmlFor="opc-demo-brief">告诉 AI 你的想法</label>
        <textarea
          id="opc-demo-brief"
          rows={3}
          maxLength={360}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="例如：我想用 Agent 自动整理播客选题…"
        />
        <button type="button" className="opc-demo-generate" onClick={generate} disabled={generating}>
          <Sparkles size={17} />
          {generating ? '正在演示 AI 构思…' : result ? '重新体验 AI 方案' : '体验 AI 共创方案'}
          <ArrowRight size={16} />
        </button>
        {result && (
          <div className="opc-demo-result" ref={resultNode} aria-live="polite">
            <small>
              <BadgeCheck size={14} />
              预设示例 · 非实时生成
            </small>
            <p>{result}</p>
            <button type="button" onClick={() => void copy()}>
              {copied ? '已复制示例' : '复制示例方案'}
            </button>
          </div>
        )}
        <p className="opc-demo-note">体验模式：内容与结果为预设示例，参与仅在本页生效。</p>
      </div>
      <footer className="opc-demo-sheet-foot">
        <button
          type="button"
          className={(panel.entry ? joined : saved) ? 'done' : ''}
          onClick={() => (panel.entry ? onToggle() : setSaved(!saved))}
        >
          {(panel.entry ? joined : saved) ? <Check size={18} /> : <Bookmark size={18} />}
          {(panel.entry ? joined : saved) ? '已加入演示工作台 · 点击取消' : detail.cta}
        </button>
      </footer>
    </dialog>
  );
}
