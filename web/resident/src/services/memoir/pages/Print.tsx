import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppleChipGroup, Button, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getBook, getMeta, requestPrint } from '../api';
import { Cover } from './Cover';
import { MemoirHeader, useMemoirDir } from './MemoirUi';
import { bookChanged } from './sync';

function PrintSkeleton() {
  return (
    <Skeleton>
      <div className="mm-book">
        <Sk w={70} h={98} />
        <Sk w="60%" h={20} />
      </div>
      <div className="mm-form">
        <Sk w="100%" h={44} />
        <Sk w="100%" h={44} />
        <Sk w="100%" h={44} />
      </div>
    </Skeleton>
  );
}

/** 申请印制成书：一期不接印厂、不在线付款，提交申请后社区工作人员联系确认排版和费用。 */
export default function Print() {
  const { id = '' } = useParams();
  const [book, reloadBook, bookError] = useLoad(() => getBook(id), [id]);
  const [meta, reloadMeta, metaError] = useLoad(getMeta);
  const toast = useToast();
  const nav = useNavigate();
  const [size, setSize] = useState('a5');
  const [copies, setCopies] = useState(2);
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const error = bookError || metaError;
  const dir = useMemoirDir();

  const submit = async () => {
    if (!book) return;
    setBusy(true);
    try {
      await requestPrint(book.id, { size, copies, contact: contact.trim(), phone: phone.trim(), note: note.trim() });
      bookChanged(book.id);
      toast('申请提交了，社区工作人员会打电话联系你');
      nav(`${BASE}/book/${book.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page mm-page mm-print-page">
      <MemoirHeader title="印制成书" fallback={`${BASE}/book/${id}`} />
      <div className={`r-scroll mm-scroll mm-print-scroll ${dir}`}>
        {error ? (
          <ErrorState
            message={error}
            onRetry={() => {
              reloadBook();
              reloadMeta();
            }}
          />
        ) : !book || !meta ? (
          <PrintSkeleton />
        ) : (
          <>
            <div className="mm-print-hero mm-in">
              <Cover book={book} />
              <div className="mm-book-info">
                <h2>{book.title}</h2>
                <small>
                  {book.written} 章 · {book.words} 字 · {book.photos} 张照片
                </small>
              </div>
            </div>
            {book.written === 0 ? <p className="mm-sub warn">还没有写好的章节，请先完成一章再申请。</p> : null}

            <section className="mm-print-group" aria-label="印制规格">
              <div className="mm-print-field">
                <span className="mm-print-label">开本</span>
                <AppleChipGroup
                  options={Object.entries(meta.print_sizes).map(([k, v]) => ({ value: k, label: v }))}
                  value={size}
                  onChange={setSize}
                  ariaLabel="选择印制开本"
                  variant="track"
                  fullWidth
                />
              </div>
              <div className="mm-print-divider" />
              <div className="mm-quantity">
                <span className="mm-print-label">印几本</span>
                <div className="mm-stepper">
                  <button
                    type="button"
                    aria-label="少一本"
                    disabled={copies <= 1}
                    onClick={() => setCopies((n) => n - 1)}
                  >
                    −
                  </button>
                  <b>{copies}</b>
                  <button
                    type="button"
                    aria-label="多一本"
                    disabled={copies >= meta.limits.copies}
                    onClick={() => setCopies((n) => n + 1)}
                  >
                    +
                  </button>
                </div>
              </div>
            </section>

            <section className="mm-print-group" aria-label="收件联系">
              <label className="mm-print-field">
                <span className="mm-print-label">联系人</span>
                <input
                  value={contact}
                  maxLength={20}
                  placeholder="请输入收件人姓名"
                  onChange={(e) => setContact(e.target.value)}
                />
              </label>
              <label className="mm-print-field">
                <span className="mm-print-label">电话</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  maxLength={20}
                  placeholder="请输入联系电话"
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              <label className="mm-print-field">
                <span className="mm-print-label">备注（选填）</span>
                <textarea
                  rows={3}
                  value={note}
                  maxLength={200}
                  placeholder="比如：想在爷爷生日前印好"
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </section>

            <p className="mm-print-note">这里只提交申请，不会扣款。社区工作人员会来电确认排版、纸张和费用。</p>
            <div className="mm-print-submit">
              <Button
                block
                loading={busy}
                disabled={!book.written || !contact.trim() || !phone.trim()}
                onClick={submit}
              >
                提交印制申请
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
