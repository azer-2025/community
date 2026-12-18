import { Copy, Download, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BillsGlassMenu, BillsHeader } from '../../bills/BillsUi';
import { BASE, dayText, deleteDoc, getDoc } from '../api';

/** 文书还没回来：起草日期 + AI 生成标签、全文纸（标题、几段正文、签名几行）、复制/下载按钮 */
function DocSkeleton() {
  return (
    <Skeleton>
      <div className="lg-doc-meta">
        <Sk w={84} h={13} r={5} style={{ margin: '3px 0' }} />
        <Sk w={52} h={18} r={6} />
      </div>
      <div className="lg-doc">
        <SkText
          widths={['14%', 0, '90%', '58%', '94%', '30%', '62%', 0, '42%', '36%', '52%']}
          size={15}
          gap={12}
          style={{ paddingTop: 6 }}
        />
      </div>
      <div className="lg-doc-btns">
        <Button kind="ghost" disabled>
          <Copy size={18} /> 复制
        </Button>
        <Button disabled>
          <Download size={18} /> 下载
        </Button>
      </div>
    </Skeleton>
  );
}

/** 文书全文：复制、下载成 txt；可以删掉。 */
export default function DocView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [d, reload, error] = useLoad(() => getDoc(Number(id)), [id]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(d?.text ?? '');
      toast('复制好了，可以粘贴到微信或文档里');
    } catch {
      toast('复制不了，请长按文字手动复制', 'err');
    }
  };
  const download = () => {
    if (!d?.text) return;
    const url = URL.createObjectURL(new Blob([d.text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${d.name}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const remove = async () => {
    if (!window.confirm('删除这份文书？删了找不回来。')) return;
    try {
      await deleteDoc(Number(id));
      toast('删掉了');
      navigate(`${BASE}/docs`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page legal-page bl-page">
      <BillsHeader
        title={d?.name ?? '文书'}
        right={
          d && (
            <BillsGlassMenu
              items={[
                {
                  key: 'copy',
                  label: '复制全文',
                  icon: <Copy size={17} strokeWidth={2} />,
                  onClick: () => void copy(),
                },
                { key: 'dl', label: '下载为 txt', icon: <Download size={17} strokeWidth={2} />, onClick: download },
                {
                  key: 'del',
                  label: '删除这份文书',
                  icon: <Trash2 size={17} strokeWidth={2} />,
                  danger: true,
                  dividerBefore: true,
                  onClick: () => void remove(),
                },
              ]}
              ariaLabel="文书操作"
            />
          )
        }
      />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !d ? (
          <DocSkeleton />
        ) : (
          <>
            <div className="lg-doc-meta">
              <span>{dayText(d.created_at)} 起草</span>
              <em>{d.label}</em>
            </div>
            <pre className="lg-doc">{d.text}</pre>
            <div className="lg-doc-btns">
              <Button kind="ghost" onClick={() => void copy()}>
                <Copy size={18} /> 复制
              </Button>
              <Button onClick={download}>
                <Download size={18} /> 下载
              </Button>
            </div>
            <p className="legal-foot">{d.disclaimer}。签字前请逐字核对，金额、日期、姓名不能错。</p>
          </>
        )}
      </div>
    </div>
  );
}
