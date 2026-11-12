import { Copy, Download, Trash2 } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { BASE, dayText, deleteDoc, getDoc } from '../api';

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
    try {
      await deleteDoc(Number(id));
      toast('删掉了');
      navigate(`${BASE}/docs`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page lg-page">
      <NavBar
        title={d?.name ?? '文书'}
        right={
          d && (
            <button type="button" className="lg-nav-btn" onClick={() => void remove()} aria-label="删除这份文书">
              <Trash2 size={18} />
            </button>
          )
        }
      />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !d ? (
          <Loading />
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
            <p className="lg-foot">{d.disclaimer}。签字前请逐字核对，金额、日期、姓名不能错。</p>
          </>
        )}
      </div>
    </div>
  );
}
