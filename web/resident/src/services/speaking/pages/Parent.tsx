import { Emoji } from '../../../components';
import { ParentHome } from '../../../kids/ParentHome';

/** 家长打开口语陪练：介绍、孩子、看练习记录、开启儿童模式。 */
export default function ParentPage() {
  return (
    <ParentHome
      title="口语陪练"
      home="/s/speaking/"
      icon={<Emoji e="🎤" size={32} />}
      headline="在情景里开口说英语"
      intro="按年级选课，问路、点餐、自我介绍……英语老师扮角色和孩子对话，听不清的词、说错的句子当场纠正。"
      points={[
        {
          icon: <Emoji e="👂" size={19} />,
          text: '孩子按住说话，说完逐词对照，没读出来的词标红',
        },
        {
          icon: <Emoji e="✏️" size={19} />,
          text: '语法用词说错了，给正确说法和中文解释，每句打分',
        },
        { icon: <Emoji e="🔒" size={19} />, text: '录音转成文字后立刻删除，不保存孩子的声音' },
      ]}
      recordsLabel="看练习记录"
      recordsPath={(id) => `/s/speaking/child/${id}`}
    />
  );
}
