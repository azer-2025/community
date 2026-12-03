import {
  AlertTriangle,
  Eye,
  FileLock2,
  FileText,
  KeyRound,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, tokenStore } from '../../../api/client';
import {
  Button,
  Empty,
  ErrorState,
  extractPilotInfo,
  NavBar,
  Pill,
  PilotNotice,
  Sk,
  Skeleton,
  useToast,
} from '../../../components';
import {
  DOC_CATEGORIES,
  deleteVaultDocItem,
  fetchVaultDocBlob,
  formatBytes,
  formatVaultTime,
  getVaultBoxOverview,
  lockVaultBox,
  resetVaultBoxBySms,
  sendVaultResetCode,
  setVaultPasscode,
  unlockVaultBox,
  updateVaultDocItem,
  uploadVaultDocItem,
  useVaultLoad,
  VAULT_BASE,
  VAULT_LOGIN_PATH,
  VAULT_QUOTA_BYTES,
  type VaultBoxOverview,
  type VaultDocCategory,
  type VaultDocItem,
  vaultPasscodeSession,
} from '../api';

function BoxSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="52%" h={22} r={8} />
        <Sk w="100%" h={12} r={999} />
        <Sk w="78%" h={15} r={6} />
      </div>
      <div className="vault-cat-grid">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="vault-card vault-sk-stack">
            <Sk w="68%" h={20} r={6} />
            <Sk w="42%" h={16} r={6} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}

/** FE-29：机密箱二次口令解锁大按钮面板 + 忘记口令透明风险清空重置抽屉 */
function BoxUnlockPanel({
  initialLockSec,
  canReset,
  onUnlocked,
}: {
  initialLockSec: number;
  canReset: boolean;
  onUnlocked: (next: VaultBoxOverview) => void;
}) {
  const toast = useToast();
  const pinId = useId();
  const phoneId = useId();
  const codeId = useId();

  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [lockSec, setLockSec] = useState(initialLockSec);

  const [resetOpen, setResetOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [devCodeHint, setDevCodeHint] = useState('');
  const [sendingSms, setSendingSms] = useState(false);
  const [ackClear, setAckClear] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    setLockSec(initialLockSec);
  }, [initialLockSec]);

  useEffect(() => {
    if (lockSec <= 0) return;
    const t = window.setInterval(() => {
      setLockSec((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockSec]);

  const appendKey = (ch: string) => {
    if (lockSec > 0 || busy) return;
    setErrMsg('');
    setPin((p) => (p.length < 12 ? p + ch : p));
  };

  const doUnlock = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || lockSec > 0 || pin.length < 4) return;
    setBusy(true);
    setErrMsg('');
    try {
      const next = await unlockVaultBox(pin);
      toast('机密证件箱已解锁');
      onUnlocked(next);
    } catch (err) {
      if (err instanceof ApiError) {
        const rem = Number((err.detail as Record<string, unknown> | undefined)?.remaining_lock_seconds ?? 0);
        if (rem > 0) setLockSec(rem);
        setErrMsg(err.message);
      } else {
        setErrMsg('解锁失败，请重试');
      }
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const sendOtp = async () => {
    if (sendingSms || !/^1\d{10}$/.test(phone.trim())) {
      toast('请先填写 11 位户主手机号', 'err');
      return;
    }
    setSendingSms(true);
    try {
      const res = await sendVaultResetCode(phone.trim());
      setDevCodeHint(res.dev_code ?? '');
      toast('验证码已发送');
    } catch (err) {
      toast(err instanceof Error ? err.message : '发送验证码失败', 'err');
    } finally {
      setSendingSms(false);
    }
  };

  const confirmResetBox = async (e: FormEvent) => {
    e.preventDefault();
    if (resetting || !ackClear || !phone.trim() || !smsCode.trim()) return;
    setResetting(true);
    try {
      const next = await resetVaultBoxBySms(phone.trim(), smsCode.trim());
      setResetOpen(false);
      toast('已核验身份并安全清空重建机密证件箱');
      onUnlocked(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : '核验或重置失败', 'err');
    } finally {
      setResetting(false);
    }
  };

  return (
    <>
      <form className="vault-card vault-lock-panel" onSubmit={doUnlock}>
        <div className="vault-title-icon">
          <Lock size={24} aria-hidden="true" />
          <h2>机密证件箱已加锁</h2>
        </div>
        <p>请输入 4～12 位数字口令解锁证件箱。</p>

        {lockSec > 0 && (
          <div className="vault-warn-box" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>口令输错保护生效中，请等待 {lockSec} 秒后再试。</span>
          </div>
        )}

        <label htmlFor={pinId} className="vault-field">
          <span>输入二次口令</span>
          <input
            id={pinId}
            type="password"
            inputMode="numeric"
            maxLength={12}
            placeholder="请输入 4～12 位口令"
            value={pin}
            disabled={busy || lockSec > 0}
            onChange={(e) => {
              setPin(e.target.value.replace(/[^0-9]/g, ''));
              setErrMsg('');
            }}
          />
        </label>

        <div className="vault-keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              className="vault-key-btn"
              disabled={busy || lockSec > 0}
              onClick={() => appendKey(d)}
            >
              {d}
            </button>
          ))}
          <button type="button" className="vault-key-btn sub" disabled={busy || lockSec > 0} onClick={() => setPin('')}>
            清空
          </button>
          <button type="button" className="vault-key-btn" disabled={busy || lockSec > 0} onClick={() => appendKey('0')}>
            0
          </button>
          <button
            type="button"
            className="vault-key-btn sub"
            disabled={busy || lockSec > 0}
            onClick={() => setPin((p) => p.slice(0, -1))}
          >
            退格
          </button>
        </div>

        {errMsg && (
          <p role="alert" className="vault-error-text">
            {errMsg}
          </p>
        )}

        <Button type="submit" block loading={busy} disabled={lockSec > 0 || pin.length < 4}>
          <LockOpen size={19} aria-hidden="true" /> 解锁机密证件箱
        </Button>

        {canReset && (
          <button type="button" className="vault-revoke-btn" onClick={() => setResetOpen(true)}>
            忘记二次口令？核验短信清空重建
          </button>
        )}
      </form>

      {resetOpen && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="关闭重置抽屉"
            onClick={() => !resetting && setResetOpen(false)}
          />
          <form
            className="vault-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vault-reset-pin-title"
            onSubmit={confirmResetBox}
          >
            <h3 id="vault-reset-pin-title">忘记二次口令 · 安全清空重建</h3>
            <div className="vault-danger-banner">
              <ShieldAlert size={20} aria-hidden="true" />
              <span>验证户主短信后，旧证件会立即失效，系统会清理原件密文。</span>
            </div>

            <label htmlFor={phoneId} className="vault-field">
              <span>户主手机号</span>
              <div className="vault-inline-add">
                <input
                  id={phoneId}
                  type="tel"
                  maxLength={11}
                  placeholder="请输入 11 位绑定手机号"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setDevCodeHint('');
                  }}
                  required
                />
                <Button kind="ghost" type="button" loading={sendingSms} onClick={() => void sendOtp()}>
                  获取验证码
                </Button>
              </div>
            </label>

            {devCodeHint && <p className="vault-dev-code">演示环境验证码：{devCodeHint}</p>}

            <label htmlFor={codeId} className="vault-field">
              <span>6 位短信验证码</span>
              <input
                id={codeId}
                type="text"
                inputMode="numeric"
                maxLength={6}
                placeholder="请输入 6 位验证码"
                value={smsCode}
                onChange={(e) => setSmsCode(e.target.value)}
                required
              />
            </label>

            <label className="vault-consent-check">
              <input type="checkbox" checked={ackClear} onChange={(e) => setAckClear(e.target.checked)} />
              <span>我已知晓后台无法找回原口令，同意不可逆清空旧机密箱并重建</span>
            </label>

            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={resetting} onClick={() => setResetOpen(false)}>
                取消
              </Button>
              <Button
                kind="danger"
                type="submit"
                loading={resetting}
                disabled={!ackClear || !phone.trim() || smsCode.trim().length < 6}
              >
                清空并重建机密箱
              </Button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/** 流式 Blob 解密预览弹层（关闭或卸载立即执行 URL.revokeObjectURL 防止内存残留） */
function StreamingBlobPreviewModal({
  item,
  blobUrl,
  contentType,
  onClose,
}: {
  item: VaultDocItem;
  blobUrl: string;
  contentType: string;
  onClose: () => void;
}) {
  return (
    <div className="vault-sheet-mask on">
      <button type="button" className="vault-sheet-backdrop" tabIndex={-1} aria-label="关闭预览" onClick={onClose} />
      <div
        className="vault-sheet vault-preview-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`预览 ${item.title}`}
      >
        <div className="vault-head-row">
          <div>
            <h3>{item.title}</h3>
            <small className="vault-meta-note">受控内存 Blob 流式解密预览 · 关闭即刻销毁对象引用</small>
          </div>
          <button type="button" className="vault-icon-close" aria-label="关闭预览并释放内存" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="vault-preview-stage">
          {contentType.startsWith('image/') ? (
            <img src={blobUrl} alt={item.title} className="vault-preview-img" />
          ) : (
            <iframe src={blobUrl} title={item.title} className="vault-preview-pdf" />
          )}
        </div>

        <Button block kind="ghost" type="button" onClick={onClose}>
          关闭预览并擦除内存缓存
        </Button>
      </div>
    </div>
  );
}

function BoxWorkspace() {
  const toast = useToast();
  const titleInputId = useId();
  const noteInputId = useId();
  const fileInputId = useId();
  const newPinId = useId();
  const confirmPinId = useId();

  const load = useCallback((signal: AbortSignal) => getVaultBoxOverview(signal), []);
  const { data, error, errorObj, reload, setData } = useVaultLoad(load, 5000);
  const pilot = extractPilotInfo(errorObj, data);

  const [activeCat, setActiveCat] = useState<VaultDocCategory | 'all'>('all');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<VaultDocItem | null>(null);
  const [uploadCat, setUploadCat] = useState<VaultDocCategory>('property');
  const [docTitle, setDocTitle] = useState('');
  const [docNote, setDocNote] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [uploadErr, setUploadErr] = useState('');

  const [pinSheetOpen, setPinSheetOpen] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmedPin, setConfirmedPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  const [previewState, setPreviewState] = useState<{
    item: VaultDocItem;
    url: string;
    contentType: string;
  } | null>(null);
  const activeBlobUrlRef = useRef<string>('');
  const activePreviewRequest = useRef<AbortController | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string>('');

  const [shredTarget, setShredTarget] = useState<VaultDocItem | null>(null);
  const [shredAck, setShredAck] = useState(false);
  const [shredding, setShredding] = useState(false);

  // 组件卸载时确保任何在途 Blob URL 100% 释放
  useEffect(() => {
    return () => {
      activePreviewRequest.current?.abort();
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = '';
      }
    };
  }, []);

  const closePreview = useCallback(() => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = '';
    }
    setPreviewState(null);
  }, []);

  const clearBoxUi = useCallback(() => {
    activePreviewRequest.current?.abort();
    closePreview();
    setLoadingPreviewId('');
    setUploadOpen(false);
    setEditTarget(null);
    setSelectedFile(null);
    setDocTitle('');
    setDocNote('');
    setPinSheetOpen(false);
    setNewPin('');
    setConfirmedPin('');
    setShredTarget(null);
  }, [closePreview]);

  const locked = data?.passcode_enabled === true && data.unlocked === false;
  const unlockExpiry = data?.unlocked_until;
  const version = data?.key_version;
  const observedVersion = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (locked) {
      clearBoxUi();
    }
  }, [locked, clearBoxUi]);
  useEffect(() => {
    if (version === undefined) return;
    if (observedVersion.current !== undefined && observedVersion.current !== version) {
      vaultPasscodeSession.lock();
      clearBoxUi();
    }
    observedVersion.current = version;
  }, [version, clearBoxUi]);
  useEffect(() => {
    const syncVisibility = () => {
      if (document.visibilityState === 'visible') {
        reload();
      } else {
        activePreviewRequest.current?.abort();
        closePreview();
        setLoadingPreviewId('');
      }
    };
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  }, [closePreview, reload]);
  useEffect(() => {
    if (!unlockExpiry) return;
    const timer = window.setTimeout(
      () => {
        vaultPasscodeSession.lock();
        clearBoxUi();
        setData((current) => (current ? { ...current, unlocked: false, unlocked_until: null, items: [] } : current));
        reload();
      },
      Math.max(0, Date.parse(unlockExpiry) - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [unlockExpiry, clearBoxUi, reload, setData]);

  const updateBox = (next: VaultBoxOverview) => {
    setData(next);
    reload();
  };

  const closePinSheet = () => {
    setPinSheetOpen(false);
    setNewPin('');
    setConfirmedPin('');
  };

  const openPreview = async (item: VaultDocItem) => {
    if (activePreviewRequest.current) return;
    const request = new AbortController();
    activePreviewRequest.current = request;
    setLoadingPreviewId(item.id);
    try {
      const { blob, contentType } = await fetchVaultDocBlob(item.id, request.signal);
      if (request.signal.aborted) return;
      if (activeBlobUrlRef.current) URL.revokeObjectURL(activeBlobUrlRef.current);
      const url = URL.createObjectURL(blob);
      activeBlobUrlRef.current = url;
      setPreviewState({ item, url, contentType });
    } catch (err) {
      if (!request.signal.aborted) toast(err instanceof Error ? err.message : '读取预览失败', 'err');
    } finally {
      activePreviewRequest.current = null;
      if (!request.signal.aborted) setLoadingPreviewId('');
    }
  };

  const submitUpload = async (e: FormEvent) => {
    e.preventDefault();
    if ((!selectedFile && !editTarget) || uploadPct !== null || !docTitle.trim()) return;
    setUploadErr('');
    setUploadPct(1);
    try {
      if (editTarget) {
        await updateVaultDocItem(editTarget.id, { category: uploadCat, title: docTitle.trim(), note: docNote.trim() });
      } else if (selectedFile) {
        await uploadVaultDocItem(uploadCat, docTitle, docNote, selectedFile, setUploadPct);
      }
      setUploadOpen(false);
      setDocTitle('');
      setDocNote('');
      setSelectedFile(null);
      setUploadPct(null);
      toast(editTarget ? '证件资料已更新' : '文件已加密存入家庭机密证件箱');
      reload();
    } catch (err) {
      setUploadPct(null);
      setUploadErr(err instanceof Error ? err.message : '保存失败，请重试');
    }
  };

  const submitSetPin = async (e: FormEvent) => {
    e.preventDefault();
    if (savingPin || !/^[0-9]{4,12}$/.test(newPin) || newPin !== confirmedPin) return;
    setSavingPin(true);
    try {
      const next = await setVaultPasscode(newPin);
      updateBox(next);
      closePinSheet();
      toast('证件箱二次口令已设置');
    } catch (err) {
      toast(err instanceof Error ? err.message : '设置口令失败', 'err');
    } finally {
      setSavingPin(false);
    }
  };

  const confirmShredSingle = async () => {
    if (!shredTarget || !shredAck || shredding) return;
    setShredding(true);
    try {
      await deleteVaultDocItem(shredTarget.id);
      if (previewState?.item.id === shredTarget.id) closePreview();
      setShredTarget(null);
      setShredAck(false);
      toast('已删除该机密证件');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '删除失败，请重试', 'err');
    } finally {
      setShredding(false);
    }
  };

  if (pilot) return <PilotNotice info={pilot} onRetry={reload} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <BoxSkeleton />;

  if (data.passcode_enabled && !data.unlocked) {
    return (
      <BoxUnlockPanel
        initialLockSec={data.remaining_lock_seconds}
        canReset={data.passcode_available === true}
        onUnlocked={updateBox}
      />
    );
  }

  const quotaBytes = data.quota_bytes || VAULT_QUOTA_BYTES;
  const usedPct = Math.min(
    100,
    Math.max(data.used_bytes > 0 ? 2 : 0, Math.round((data.used_bytes / quotaBytes) * 100)),
  );
  const visibleItems = activeCat === 'all' ? data.items : data.items.filter((it) => it.category === activeCat);

  return (
    <>
      {/* 2GB 独立空间进度卡 + 二次口令锁控制栏 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <FileLock2 size={22} aria-hidden="true" />
            <h2>2 GB 独立加密空间</h2>
          </div>
          <Pill tone={data.passcode_enabled ? 'green' : 'blue'}>
            {data.passcode_enabled ? '二次口令保护中' : '一户一密保护中'}
          </Pill>
        </div>

        <div
          className="vault-quota-bar"
          role="progressbar"
          aria-label="家庭机密证件箱空间使用量"
          aria-valuemin={0}
          aria-valuemax={quotaBytes}
          aria-valuenow={data.used_bytes}
        >
          <span style={{ width: `${usedPct}%` }} />
        </div>
        <p className="vault-meta-note">
          已加密使用 <strong>{formatBytes(data.used_bytes)}</strong> / {formatBytes(quotaBytes)}（共 {data.items.length}{' '}
          份）· 仅本住户组可访问
        </p>

        <div className="vault-action-row">
          <Button
            type="button"
            onClick={() => {
              if (activeCat !== 'all') setUploadCat(activeCat);
              setEditTarget(null);
              setDocTitle('');
              setDocNote('');
              setSelectedFile(null);
              setUploadErr('');
              setUploadOpen(true);
            }}
          >
            <Plus size={18} aria-hidden="true" /> 加密上传证件
          </Button>
          {data.passcode_enabled && (
            <Button
              kind="ghost"
              type="button"
              onClick={() => {
                const request = lockVaultBox();
                clearBoxUi();
                setData({ ...data, unlocked: false, unlocked_until: null, items: [] });
                reload();
                void request.then(
                  () => toast('证件箱已上锁'),
                  () => toast('本页已上锁，暂未确认服务端撤销', 'err'),
                );
              }}
            >
              <Lock size={17} aria-hidden="true" /> 立即锁箱
            </Button>
          )}
          {data.passcode_available && (
            <Button kind="ghost" type="button" onClick={() => setPinSheetOpen(true)}>
              <KeyRound size={17} aria-hidden="true" /> {data.passcode_enabled ? '修改二次口令' : '设二次口令锁'}
            </Button>
          )}
        </div>
      </section>

      {/* 四类证件宫格筛选 */}
      <div className="vault-cat-grid" role="tablist" aria-label="按证件分类筛选">
        {DOC_CATEGORIES.map((cat) => {
          const selected = activeCat === cat.key;
          const cnt = data.category_counts[cat.key] ?? 0;
          return (
            <button
              key={cat.key}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`vault-cat-tile${selected ? ' on' : ''}`}
              onClick={() => setActiveCat(selected ? 'all' : cat.key)}
            >
              <div className="vault-head-row">
                <strong>{cat.name}</strong>
                <Pill tone={selected ? 'blue' : 'gray'}>{cnt} 份</Pill>
              </div>
              <small>{cat.desc}</small>
            </button>
          );
        })}
      </div>

      {/* 证件列表 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <h3>
            {activeCat === 'all'
              ? '全部加密证件'
              : (DOC_CATEGORIES.find((c) => c.key === activeCat)?.name ?? '分类证件')}
          </h3>
          {activeCat !== 'all' && (
            <button type="button" className="vault-text-btn" onClick={() => setActiveCat('all')}>
              显示全部
            </button>
          )}
        </div>

        {visibleItems.length === 0 ? (
          <Empty>
            <b>当前分类暂无加密证件</b>
            <p>支持上传 JPG、PNG、WebP 或 PDF（单文件 ≤ 20 MB），经中台验魔数加密后落入私有桶。</p>
          </Empty>
        ) : (
          <ul className="vault-doc-list">
            {visibleItems.map((item) => {
              const catMeta = DOC_CATEGORIES.find((c) => c.key === item.category);
              return (
                <li key={item.id} className="vault-doc-item">
                  <div className="vault-head-row">
                    <div className="vault-title-icon">
                      <FileText size={20} aria-hidden="true" />
                      <strong>{item.title}</strong>
                    </div>
                    <Pill tone="blue">{catMeta?.badge ?? '加密私档'}</Pill>
                  </div>
                  {item.note && <p>{item.note}</p>}
                  <small className="vault-meta-note">
                    {formatBytes(item.size_bytes)} · 存入于 {formatVaultTime(item.created_at)} · 密钥 v
                    {item.key_version}
                  </small>
                  <div className="vault-doc-btns">
                    <Button
                      kind="ghost"
                      type="button"
                      loading={loadingPreviewId === item.id}
                      onClick={() => void openPreview(item)}
                    >
                      <Eye size={16} aria-hidden="true" /> 解密预览
                    </Button>
                    <Button
                      kind="ghost"
                      type="button"
                      onClick={() => {
                        setEditTarget(item);
                        setUploadCat(item.category);
                        setDocTitle(item.title);
                        setDocNote(item.note);
                        setSelectedFile(null);
                        setUploadErr('');
                        setUploadOpen(true);
                      }}
                    >
                      <Pencil size={16} aria-hidden="true" /> 编辑
                    </Button>
                    <Button
                      kind="ghost"
                      type="button"
                      onClick={() => {
                        setShredTarget(item);
                        setShredAck(false);
                      }}
                    >
                      <Trash2 size={16} aria-hidden="true" /> 删除
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 上传抽屉 */}
      {uploadOpen && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="关闭上传抽屉"
            onClick={() => uploadPct === null && setUploadOpen(false)}
          />
          <form
            className="vault-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vault-upload-title"
            onSubmit={submitUpload}
          >
            <h3 id="vault-upload-title">{editTarget ? '编辑证件资料' : '加密上传家庭机密证件'}</h3>

            <div className="vault-chip-row" role="radiogroup" aria-label="选择证件类别">
              {DOC_CATEGORIES.map((c) => {
                const on = uploadCat === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    className={`vault-tag-chip${on ? ' on' : ''}`}
                    aria-pressed={on}
                    onClick={() => setUploadCat(c.key)}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>

            <label htmlFor={titleInputId} className="vault-field">
              <span>证件名称（必填）</span>
              <input
                id={titleInputId}
                type="text"
                maxLength={100}
                placeholder="例如：1栋201不动产权证首页"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                required
              />
            </label>

            <label htmlFor={noteInputId} className="vault-field">
              <span>备注说明（选填）</span>
              <input
                id={noteInputId}
                type="text"
                maxLength={500}
                placeholder="例如：2026 年续签存档"
                value={docNote}
                onChange={(e) => setDocNote(e.target.value)}
              />
            </label>

            {!editTarget && (
              <label htmlFor={fileInputId} className="vault-file-drop">
                <Upload size={22} aria-hidden="true" />
                <span>
                  {selectedFile
                    ? `${selectedFile.name}（${formatBytes(selectedFile.size)}）`
                    : '选择 JPG / PNG / WebP 图片或 PDF（≤ 20 MB）'}
                </span>
                <input
                  id={fileInputId}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setSelectedFile(f);
                    if (f && !docTitle.trim()) setDocTitle(f.name.replace(/\.[^.]+$/, ''));
                    setUploadErr('');
                  }}
                />
              </label>
            )}

            {!editTarget && uploadPct !== null && (
              <div className="vault-upload-prog" role="status">
                <div className="vault-quota-bar">
                  <span style={{ width: `${uploadPct}%` }} />
                </div>
                <small>正在社区内网加密写入… {uploadPct}%</small>
              </div>
            )}

            {uploadErr && (
              <p role="alert" className="vault-error-text">
                {uploadErr}
              </p>
            )}

            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={uploadPct !== null} onClick={() => setUploadOpen(false)}>
                取消
              </Button>
              <Button
                type="submit"
                loading={uploadPct !== null}
                disabled={(!editTarget && !selectedFile) || !docTitle.trim()}
              >
                {editTarget ? '保存修改' : '加密存入机密箱'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* 设置二次口令锁抽屉 */}
      {pinSheetOpen && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="关闭口令设置"
            onClick={() => !savingPin && closePinSheet()}
          />
          <form
            className="vault-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vault-set-pin-title"
            onSubmit={submitSetPin}
          >
            <h3 id="vault-set-pin-title">{data.passcode_enabled ? '修改二次口令' : '设置家庭机密箱二次口令锁'}</h3>
            <p className="vault-sheet-desc">
              开启后，即使他人拿到已登录手机，未输入此口令也无法查看机密证件箱。请注意：社区后台不保存口令明文，若遗忘只能经户主短信核验后清空重建机密箱。
            </p>
            <label htmlFor={newPinId} className="vault-field">
              <span>设置 4～12 位二次口令</span>
              <input
                id={newPinId}
                type="password"
                inputMode="numeric"
                minLength={4}
                maxLength={12}
                placeholder="请输入 4～12 位数字"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/[^0-9]/g, ''))}
                required
              />
            </label>
            <label className="vault-field" htmlFor={confirmPinId}>
              <span>再输入一次口令</span>
              <input
                id={confirmPinId}
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={12}
                value={confirmedPin}
                onChange={(e) => setConfirmedPin(e.target.value.replace(/[^0-9]/g, ''))}
                required
              />
            </label>
            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={savingPin} onClick={closePinSheet}>
                暂不设置
              </Button>
              <Button type="submit" loading={savingPin} disabled={newPin.length < 4 || newPin !== confirmedPin}>
                {data.passcode_enabled ? '保存新口令' : '确认开启口令锁'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* 单条证件物理粉碎确认抽屉 */}
      {shredTarget && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="取消删除"
            onClick={() => !shredding && setShredTarget(null)}
          />
          <div className="vault-sheet" role="dialog" aria-modal="true" aria-labelledby="vault-shred-doc-title">
            <h3 id="vault-shred-doc-title">删除这份证件？</h3>
            <div className="vault-danger-banner">
              <ShieldAlert size={20} aria-hidden="true" />
              <span>
                将从当前证件箱和私有存储中删除「<strong>{shredTarget.title}</strong>」。
              </span>
            </div>
            <label className="vault-consent-check">
              <input type="checkbox" checked={shredAck} onChange={(e) => setShredAck(e.target.checked)} />
              <span>我确认删除这份证件</span>
            </label>
            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={shredding} onClick={() => setShredTarget(null)}>
                先保留
              </Button>
              <Button
                kind="danger"
                type="button"
                loading={shredding}
                disabled={!shredAck}
                onClick={() => void confirmShredSingle()}
              >
                确认删除
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* 流式 Blob 解密预览弹层 */}
      {previewState && (
        <StreamingBlobPreviewModal
          item={previewState.item}
          blobUrl={previewState.url}
          contentType={previewState.contentType}
          onClose={closePreview}
        />
      )}
    </>
  );
}

export default function BoxPage() {
  return (
    <div className="r-page vault-page">
      <NavBar title="家庭机密证件箱" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {tokenStore.get() ? (
            <BoxWorkspace />
          ) : (
            <section className="vault-card">
              <Empty>
                <b>请先登录居民账号</b>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/box`)}`}
              >
                居民登录
              </Link>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
