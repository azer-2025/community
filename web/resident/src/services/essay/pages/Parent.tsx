import { Emoji } from '../../../components';
import { ParentHome } from '../../../kids/ParentHome';

/** 说明清单每条前的小 emoji：往下挪 2px 对齐第一行字 */

/** 家长打开作文批改：介绍、孩子、看批改记录、开启儿童模式。 */
export default function ParentPage() {
  return (
    <ParentHome
      title="作文批改"
      home="/s/essay/"
      icon={<Emoji e="📝" size={30} tile={56} color="#d0631f" />}
      headline="像老师一样逐段批改作文"
      intro="孩子拍下写好的作文或直接输入，逐段点评优点和问题、给修改建议，找出错别字病句，打分分档，再给一篇同题参考范文对照。"
      points={[
        { icon: <Emoji e="📷" size={19} />, text: '拍照认字，一次最多 4 页；照片认完字就删除' },
        { icon: <Emoji e="📖" size={19} />, text: '范文标明「参考范文」「AI 生成」，只给孩子对照学习' },
        { icon: <Emoji e="✍️" size={19} />, text: '不代写：作文少于 50 字不批改，要孩子自己先写完' },
      ]}
      recordsLabel="看批改记录"
      recordsPath={(id) => `/s/essay/child/${id}`}
    />
  );
}
