import {
  AudioLines,
  BookOpen,
  Bot,
  BriefcaseBusiness,
  CalendarDays,
  ClipboardCheck,
  CodeXml,
  FileText,
  FolderKanban,
  GraduationCap,
  Handshake,
  Image,
  Laptop,
  Lightbulb,
  type LucideIcon,
  MessagesSquare,
  Presentation,
  Rocket,
  UsersRound,
  Workflow,
} from 'lucide-react';

/** 这里只提供可在本地完成的练习，不伪造认证、活动、项目订单或合作资格。 */
export interface Guide {
  id: string;
  icon: LucideIcon;
  kind: string;
  title: string;
  intro: string;
  steps: string[];
  outcome: string;
  template?: string;
  drawing?: boolean;
}

export interface Stage {
  id: string;
  name: string;
  icon: LucideIcon;
  description: string;
  guides: Guide[];
}

export const stages: Stage[] = [
  {
    id: 'learn',
    name: '培训认证',
    icon: GraduationCap,
    description: '从 AI 基础到第一份作品集。可自主练习，认证暂未开放。',
    guides: [
      {
        id: 'ai-basics',
        icon: BookOpen,
        kind: 'AI 通识',
        title: '怎样判断 AI 的回答靠不靠谱？',
        intro: '用一份模拟项目简报，练习提问和核对事实。',
        steps: [
          '读一遍下面的简报，先标出已经确定的时间和人数。',
          '把模板交给你使用的 AI 助手，查看它怎样处理缺失的信息。',
          '逐项核对。若回答给出了具体地点或报名网址，追问原文依据，删除没有出处的细节。',
        ],
        template:
          '简报：周六下午计划举办一场 20 人的 AI 创作分享会，场地待定。请只按简报列出时间、人数、地点和报名方式。没有提到的内容写“未说明”，不要猜测。',
        outcome: '一份核对表，能区分原文事实、待定事项和 AI 补写的内容。',
      },
      {
        id: 'agent',
        icon: Bot,
        kind: '智能体入门',
        title: '搭一个会议纪要助手',
        intro: '把零散讨论整理成任务、负责人和截止时间。',
        steps: [
          '写一段虚构的产品讨论，包含一个已确认任务和一个尚未决定的提议。',
          '使用下面的角色指令。先检查助手有没有把提议误当成任务。',
          '去掉负责人再试一次，确认助手会提出问题，而不是替团队做决定。',
        ],
        template:
          '你是会议记录助手。仅根据下面的模拟讨论，按“决定 / 任务 / 负责人 / 截止时间 / 待确认问题”输出。缺失信息写“待确认”，不要分派任务或发送消息。讨论：[粘贴示例]',
        outcome: '一条可复用的角色指令和两组不同输入的测试结果。',
      },
      {
        id: 'aigc',
        icon: Image,
        kind: 'AIGC 创作',
        title: '为一场 AI 沙龙设计主视觉',
        intro: '固定配色和构图，只调整一个变量来比较效果。',
        steps: [
          '把观众设为第一次参加 AI 沙龙的开发者，画面主体只保留一台电脑。',
          '用示例提示词生成第一版。第二版只把“俯视”换成“平视”，其余保持相同。',
          '对照两版的主体辨识度、留白和标题可读性，选出更适合手机浏览的一版。',
        ],
        template:
          '竖版活动海报，俯视一台打开的笔记本电脑，屏幕中抽象的蓝色光线向外生长，暖白背景，顶部三分之一留白，不要文字或标识。',
        outcome: '两版海报草图，以及一段说明你为什么选其中一版的短评。',
        drawing: true,
      },
      {
        id: 'portfolio',
        icon: FolderKanban,
        kind: '作品集',
        title: '用一页讲清你的项目',
        intro: '从需求、取舍到交付，留下可复现的过程。',
        steps: [
          '用一句话说明谁需要什么、怎样判断结果可用。',
          '选出初稿和最终稿，标明修改前后有何不同、你负责了哪部分。',
          '列出使用的工具、素材来源、验证过程和仍有的局限。演练项目请注明“个人练习”。',
        ],
        template: '项目名称：\n使用场景：\n我的职责：\n初版问题：\n改进与验证：\n成果展示：\n素材与授权：\n后续改进：',
        outcome: '一页有过程、有证据的项目作品集，而不只是一张结果图。',
      },
    ],
  },
  {
    id: 'event',
    name: '主题活动',
    icon: CalendarDays,
    description: '暂无开放报名的活动。先用这些练习准备分享、组队和路演。',
    guides: [
      {
        id: 'salon',
        icon: MessagesSquare,
        kind: '沙龙准备',
        title: '准备一次三分钟技术分享',
        intro: '围绕一次真实的失败，讲清解决思路。',
        steps: [
          '用半分钟说清原目标。',
          '展示一次失败的输入和输出，解释你做过的改动。',
          '演示改进版，最后留一个希望向同行请教的问题。',
        ],
        outcome: '一份三分钟讲稿和一组前后对比图。',
      },
      {
        id: 'hackathon',
        icon: Laptop,
        kind: '黑客松准备',
        title: '把想法缩小到一天能做完',
        intro: '选一个可演示的核心流程，排出组队分工。',
        steps: [
          '写下目标用户和最急需解决的一个问题。',
          '列出一个输入、一种处理过程和一个结果。把非必要功能移到下一版。',
          '分别安排原型、实现、测试和展示，预留最后一小时排练。',
        ],
        outcome: '一张按小时拆分的开发清单和可演示的最小原型。',
      },
      {
        id: 'pitch',
        icon: Presentation,
        kind: '路演准备',
        title: '用三页讲清项目价值',
        intro: '让听众知道谁会用、怎么用、还缺什么。',
        steps: [
          '第一页给出具体使用场景，说明现有做法哪里费力。',
          '第二页直接展示从输入到结果的完整过程。',
          '第三页区分已验证事实与假设，写出下一步需要怎样的反馈。',
        ],
        outcome: '三页路演提纲和一次计时演练记录。',
      },
    ],
  },
  {
    id: 'dev',
    name: '开发者社区',
    icon: CodeXml,
    description: '可复制项目模板，练习协作分工。线上组队与任务发布暂未开放。',
    guides: [
      {
        id: 'knowledge',
        icon: FileText,
        kind: '模板知识库',
        title: '一页需求说明书',
        intro: '把模糊想法写成可开发、可验收的需求。',
        steps: [
          '用一条用户故事限定场景。',
          '各写一个正常输入和异常输入，并给出预期输出。',
          '列出这次不做的功能，避免不断扩大范围。',
        ],
        template: '作为[角色]，我希望[操作]，以便[目标]。\n输入样例：\n预期输出：\n异常场景：\n验收条件：\n本次不做：',
        outcome: '一份可以交给其他开发者复核的需求说明书。',
      },
      {
        id: 'collaboration',
        icon: UsersRound,
        kind: '任务协作',
        title: '把功能拆成协作任务',
        intro: '明确依赖关系、交付物和验收人。',
        steps: [
          '把一个功能拆成素材准备、原型、实现和测试。',
          '为每项写明前置条件、负责人和交付标准，不填写真实个人资料。',
          '先找出可以并行的部分，再排检查顺序。',
        ],
        template: '任务：\n负责人角色：\n依赖：\n交付物：\n验收人角色：\n通过标准：\n待解决问题：',
        outcome: '一份可复用的协作任务卡。',
      },
    ],
  },
  {
    id: 'project',
    name: '项目实训',
    icon: Workflow,
    description: '以下均为模拟练习，不是企业委托或付费订单。',
    guides: [
      {
        id: 'content',
        icon: AudioLines,
        kind: 'AIGC 内容实训',
        title: '为一款虚构产品做发布素材',
        intro: '从文案、分镜到主视觉，完成一套内容交付。',
        steps: [
          '给虚构的读书笔记工具写一段 80 字以内的产品介绍，不编造用户评价。',
          '用“遇到问题、使用工具、得到结果”写三段分镜，每段包含画面和旁白。',
          '为首帧制作一张主视觉，检查文字、配色和素材授权。',
        ],
        outcome: '一段介绍、三段分镜和一张原创主视觉，统一标注为模拟项目。',
        drawing: true,
      },
      {
        id: 'automation',
        icon: Workflow,
        kind: '企业数字化实训',
        title: '把周报汇总做成自动化流程',
        intro: '用模拟表格设计输入校验、汇总和人工复核。',
        steps: [
          '创建一份模拟表，列名为任务、负责人代号、进度、截止日期，插入一条缺失日期的记录。',
          '按进度分组，单独整理异常和已逾期任务，不自动补全缺失内容。',
          '对照源表检查总数，设计提交前人工确认的节点。',
        ],
        outcome: '一张流程图、一份周报样例和可重复执行的核对清单。',
      },
    ],
  },
  {
    id: 'work',
    name: '就业创业',
    icon: BriefcaseBusiness,
    description: '暂无数字岗位或项目订单。用作品集练习求职、交付和创业验证。',
    guides: [
      {
        id: 'jobs',
        icon: BriefcaseBusiness,
        kind: '求职准备',
        title: '把作品集对准目标岗位',
        intro: '从岗位需求反推作品和技能证据。',
        steps: [
          '选一个方向，例如 AI 应用开发或 AIGC 内容策划。',
          '列出三项核心能力，用做过的演示、代码或设计过程逐项佐证。',
          '标明个人贡献与尚未掌握的能力，准备一个补足缺口的小项目。',
        ],
        outcome: '一份岗位能力对照表，以及一页有针对性的作品介绍。',
      },
      {
        id: 'delivery',
        icon: ClipboardCheck,
        kind: '项目订单演练',
        title: '从报价到验收，做一份交付单',
        intro: '试算工时，约定修改轮次与交付边界。',
        steps: [
          '用一个练习项目模拟订单，列明交付文件、规格和不含内容。',
          '按阶段估算工时，列明工具成本和可修改轮次。',
          '逐项核对验收标准，注明第三方素材和使用限制。',
        ],
        template:
          '模拟项目：\n交付内容及格式：\n范围外事项：\n里程碑：\n预计工时和费用：\n修改轮次：\n验收标准：\n素材授权：',
        outcome: '一份可复核的模拟交付单，不产生真实订单。',
      },
      {
        id: 'startup',
        icon: Lightbulb,
        kind: '创业练习',
        title: '验证第一个产品想法',
        intro: '在投入开发前，先定义最需要验证的假设。',
        steps: [
          '描述一类具体用户遇到的重复问题。',
          '画出最简原型，设计不带诱导性的使用问题。',
          '提前规定观察到什么就继续、调整或放弃，并把未知部分标为待验证。',
        ],
        outcome: '一页产品假设和验证计划。',
      },
    ],
  },
  {
    id: 'partner',
    name: '社区合伙人',
    icon: Handshake,
    description: '远期成长方向，暂未开放招募或资格申请。',
    guides: [
      {
        id: 'partner-plan',
        icon: Rocket,
        kind: '远期规划',
        title: '把一次实践整理成共创方案',
        intro: '从分享经验开始，设计一场可复用的项目工作坊。',
        steps: [
          '选择一件自己完成并可公开演示的作品。',
          '写下参与者需要的基础、工具和时间，把项目拆成可跟做的步骤。',
          '设计一次成果互评，整理可复用的模板、授权说明和复盘问题。',
        ],
        outcome: '一份工作坊草案，仅供个人准备，不代表已取得合伙人资格。',
      },
    ],
  },
];
