import { Archive, Download, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { formatSize, getExport, startExport } from '../api';
import { monthDay, usePoll } from '../sheet';

/** 打包下载（A5-35）：全部照片原图打成一个压缩包，在后台打，打好了发消息；3 天内能下载。 */
export default function ExportPage() {
  const toast = useToast();
  const [data, reload, error] = useLoad(getExport, []);
  const [busy, setBusy] = useState(false);
  const exp = data?.export;
  const waiting = exp?.status === 'queued' || exp?.status === 'running';
  usePoll(reload, waiting, 3000);
  const start = async () => {
    setBusy(true);
    try {
      await startExport();
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="r-page">
      <NavBar title="打包下载" />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!error && !data && <Loading />}
        {data && (
          <div className="album-export">
            <span className="album-export-ic">
              {waiting ? <LoaderCircle className="album-spin" size={34} /> : <Archive size={34} strokeWidth={1.6} />}
            </span>
            {exp?.status === 'done' && exp.url ? (
              <>
                <b>打好了，{exp.photos} 张照片</b>
                <small>
                  压缩包 {formatSize(exp.size)}，{exp.expires_at && monthDay(exp.expires_at)}前都能下载
                </small>
                <a className="r-btn block" href={exp.url} download>
                  <Download size={18} /> 下载压缩包
                </a>
                <Button kind="ghost" block loading={busy} onClick={start}>
                  重新打包
                </Button>
              </>
            ) : waiting ? (
              <>
                <b>正在打包</b>
                <small>照片多的要几分钟，打好了会在「消息」里告诉您，可以先去看别的。</small>
              </>
            ) : (
              <>
                <b>把全家 {data.photos} 张照片打成一个压缩包</b>
                <small>
                  都是原图，文件名是拍摄时间。
                  {exp?.status === 'expired' && '上次打的包已经过期删掉了。'}
                  {exp?.status === 'failed' && '上次没打包成，再试一次。'}
                </small>
                <Button block loading={busy} disabled={!data.photos} onClick={start}>
                  开始打包
                </Button>
              </>
            )}
            <p className="album-foot">下载链接点开后 10 分钟内有效，过了回这里再点一次就行；压缩包 3 天后自动删掉。</p>
          </div>
        )}
      </div>
    </div>
  );
}
