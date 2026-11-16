import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getBook, getMeta, requestPrint } from '../api';

/** 书和开本还没回来：书名说明卡（书名、几章几字的一段话）+ 申请表（开本两个选项、印几本、联系人、电话、想说的） */
function PrintSkeleton() {
  return (
    <Skeleton>
      <div className="mm-hero">
        <div style={{ flex: 1 }}>
          <Sk w={130} h={17} r={6} style={{ margin: '3px 0 9px' }} />
          <Sk w="96%" h={15} r={5} style={{ margin: '4px 0 9px' }} />
          <Sk w="92%" h={15} r={5} style={{ margin: '0 0 9px' }} />
          <Sk w="30%" h={15} r={5} style={{ margin: '0 0 4px' }} />
        </div>
      </div>
      <div className="mm-card mm-form">
        <div>
          <span>开本</span>
          <div className="mm-seg">
            <Sk w="50%" h={44} r={12} style={{ flex: 1 }} />
            <Sk w="50%" h={44} r={12} style={{ flex: 1 }} />
          </div>
        </div>
        <div>
          <span>印几本</span>
          <div className="mm-stepper">
            <Sk w={40} h={40} r="50%" />
            <Sk w={20} h={19} r={5} />
            <Sk w={40} h={40} r="50%" />
          </div>
        </div>
        {['联系人', '电话'].map((k) => (
          <div key={k}>
            <span>{k}</span>
            <Sk w="100%" h={44} r={10} />
          </div>
        ))}
        <div>
          <span>想说的</span>
          <Sk w="100%" h={94} r={10} />
        </div>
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

  const submit = async () => {
    if (!book) return;
    setBusy(true);
    try {
      await requestPrint(book.id, { size, copies, contact: contact.trim(), phone: phone.trim(), note: note.trim() });
      toast('申请提交了，社区工作人员会打电话联系你');
      nav(`${BASE}/book/${book.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page mm-page">
      <NavBar title="印制成书" />
      <div className="r-scroll mm-scroll">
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
            <div className="mm-hero">
              <div>
                <h2>《{book.title}》</h2>
                <p>
                  写好 {book.written} 章、{book.words} 字、{book.photos}{' '}
                  张照片。提交申请后，社区工作人员会联系你确认排版、纸张和费用，线下印好送到家。
                </p>
              </div>
            </div>
            {book.written === 0 && <p className="mm-sub pad warn">还没有写好的章节，先整理几章再申请。</p>}
            <div className="mm-card mm-form">
              <div>
                <span>开本</span>
                <div className="mm-seg">
                  {Object.entries(meta.print_sizes).map(([k, v]) => (
                    <button key={k} type="button" aria-pressed={size === k} onClick={() => setSize(k)}>
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span>印几本</span>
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
              <label>
                <span>联系人</span>
                <input value={contact} maxLength={20} onChange={(e) => setContact(e.target.value)} />
              </label>
              <label>
                <span>电话</span>
                <input inputMode="tel" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} />
              </label>
              <label>
                <span>想说的</span>
                <textarea
                  rows={3}
                  value={note}
                  maxLength={200}
                  placeholder="比如：想在爷爷生日前印好"
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </div>
            <p className="mm-sub pad">一期不在线付款，也不直接对接印厂，提交的只是申请。</p>
          </>
        )}
      </div>
      {book && meta && (
        <div className="mm-bar">
          <Button block loading={busy} disabled={!book.written || !contact.trim() || !phone.trim()} onClick={submit}>
            提交印制申请
          </Button>
        </div>
      )}
    </div>
  );
}
