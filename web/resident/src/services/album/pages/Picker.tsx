import { type ReactNode, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../../components';
import type { Summary } from '../api';
import { addFiles } from '../queue';

/** 选照片：手机相册多选，选好就开始传并打开上传页。 */
export function Picker({
  limits,
  className,
  label,
  children,
}: {
  limits: Summary['upload'];
  className: string;
  label: string;
  children: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const toast = useToast();
  const onPick = (files: FileList | null) => {
    if (!files?.length) return;
    const dropped = addFiles([...files], limits);
    if (dropped) toast(`一次最多传 ${limits.batch_max} 张，先传前 ${limits.batch_max} 张`, 'err');
    if (input.current) input.current.value = ''; // 同样几张再选一次也能触发
    navigate('/s/album/upload');
  };
  return (
    <>
      <button type="button" className={className} aria-label={label} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={limits.types.join(',')}
        multiple
        hidden
        onChange={(e) => onPick(e.target.files)}
      />
    </>
  );
}
