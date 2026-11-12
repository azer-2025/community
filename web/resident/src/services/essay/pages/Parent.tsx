import { BookOpenText, PenLine, ScanText, ShieldCheck } from 'lucide-react';
import { ParentHome } from '../../../kids/ParentHome';

/** 家长打开作文批改：介绍、孩子、看批改记录、开启儿童模式。 */
export default function ParentPage() {
  return (
    <ParentHome
      title="作文批改"
      home="/s/essay/"
      icon={<PenLine size={30} strokeWidth={1.7} />}
      headline="像老师一样逐段批改作文"
      intro="孩子拍下写好的作文或直接输入，逐段点评优点和问题、给修改建议，找出错别字病句，打分分档，再给一篇同题参考范文对照。"
      points={[
        { icon: <ScanText size={18} />, text: '拍照认字，一次最多 4 页；照片认完字就删除' },
        { icon: <BookOpenText size={18} />, text: '范文标明「参考范文」「AI 生成」，只给孩子对照学习' },
        { icon: <ShieldCheck size={18} />, text: '不代写：作文少于 50 字不批改，要孩子自己先写完' },
      ]}
      recordsLabel="看批改记录"
      recordsPath={(id) => `/s/essay/child/${id}`}
    />
  );
}
