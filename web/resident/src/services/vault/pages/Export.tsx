import { AlertTriangle, Archive, CheckCircle2, Clock, Download, Flame, ShieldAlert } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { Button, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useToast } from '../../../components';
import {
  downloadVaultExportBlob,
  formatBytes,
  formatVaultTime,
  getLatestVaultExport,
  getVaultBoxOverview,
  requestVaultExport,
  shredEntireHouseholdVault,
  useVaultLoad,
  VAULT_BASE,
  VAULT_LOGIN_PATH,
  type VaultShredResult,
} from '../api';

const CONFIRM_WORD = '彻底粉碎';

function formatMinSec(sec: number): string {
  const safe = Math.max(0, sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function ExportSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="54%" h={22} r={8} />
        <Sk w="92%" h={17} r={6} />
        <Sk w="100%" h={48} r={12} />
      </div>
      <div className="vault-card vault-sk-stack">
        <Sk w="48%" h={22} r={8} />
        <Sk w="86%" h={16} r={6} />
      </div>
    </Skeleton>
  );
}

function ExportAndShredWorkspace() {
  const toast = useToast();
  const wordInputId = useId();

  const load = useCallback(async (signal: AbortSignal) => {
    const [latestExport, box] = await Promise.all([
      getLatestVaultExport(signal),
      getVaultBoxOverview(signal).catch(() => null),
    ]);
    return { latestExport, box };
  }, []);

  const { data, error, reload, setData } = useVaultLoad(load);
  const [creating, setCreating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [remainSec, setRemainSec] = useState(0);

  const [shredOpen, setShredOpen] = useState(false);
  const [shredChecked, setShredChecked] = useState(false);
  const [confirmInput, setConfirmInput] = useState('');
  const [shredding, setShredding] = useState(false);
  const [shredReceipt, setShredReceipt] = useState<VaultShredResult | null>(null);

  const job = data?.latestExport ?? null;

  useEffect(() => {
    setRemainSec(job?.status === 'ready' ? job.remaining_seconds : 0);
  }, [job]);

  useEffect(() => {
    if (remainSec <= 0) return;
    const t = window.setInterval(() => {
      setRemainSec((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [remainSec]);

  const startExport = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const nextJob = await requestVaultExport();
      setData((cur) => (cur ? { ...cur, latestExport: nextJob } : { latestExport: nextJob, box: null }));
      setRemainSec(nextJob.remaining_seconds);
      toast('离线主权归档包已生成，请在 10 分钟内下载');
    } catch (err) {
      toast(err instanceof Error ? err.message : '打包失败，请稍后重试', 'err');
    } finally {
      setCreating(false);
    }
  };

  const triggerDownload = async () => {
    if (!job || downloading) return;
    setDownloading(true);
    try {
      const { blob, filename } = await downloadVaultExportBlob(job.id, job.download_token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 500);
      toast('已开始下载离线归档包，请妥善加密保存副本');
    } catch (err) {
      toast(err instanceof Error ? err.message : '下载链接已失效，请重新生成', 'err');
      reload();
    } finally {
      setDownloading(false);
    }
  };

  const executeHouseholdShred = async (e: FormEvent) => {
    e.preventDefault();
    if (shredding || !shredChecked || confirmInput.trim() !== CONFIRM_WORD) return;
    setShredding(true);
    try {
      const res = await shredEntireHouseholdVault(CONFIRM_WORD);
      setShredReceipt(res);
      setShredOpen(false);
      setShredChecked(false);
      setConfirmInput('');
      toast('整户家庭私档已完成彻底物理粉碎与密钥轮换');
      reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : '物理粉碎执行失败，请重试', 'err');
    } finally {
      setShredding(false);
    }
  };

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <ExportSkeleton />;

  const docCount = data.box?.items.length ?? 0;

  return (
    <>
      {/* FE-33：一键导出家庭离线归档包向导 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <Archive size={22} aria-hidden="true" />
            <h2>导出自包含离线归档包</h2>
          </div>
          <Pill tone="blue">数据可携带权</Pill>
        </div>

        <p>将您在本社区合法权限范围内的私档打包为独立离线副本，退租搬迁或自家留档时随时带走：</p>

        <ul className="vault-scope-checklist">
          <li>
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>本户最小急救与入户胶囊快照（HTML / JSON）</span>
          </li>
          <li>
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>家庭机密证件箱已解锁附件与目录清单（当前 {docCount} 份）</span>
          </li>
          <li>
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>全链路防篡改隐私透明账本完整记录（CSV 含哈希指纹）</span>
          </li>
        </ul>

        {job && job.status === 'ready' && remainSec > 0 ? (
          <div className="vault-export-ready" role="status">
            <div className="vault-head-row">
              <strong>归档包 {job.id} 已就绪</strong>
              <span className="vault-emg-timer">
                <Clock size={14} aria-hidden="true" /> {formatMinSec(remainSec)} 后失效
              </span>
            </div>
            <p className="vault-meta-note">
              共 {job.file_count} 项文件（{formatBytes(job.size_bytes)}）· 下载前系统将二次复核您的最新权限
            </p>
            <Button block loading={downloading} onClick={() => void triggerDownload()}>
              <Download size={18} aria-hidden="true" /> 立即下载离线归档包（{formatMinSec(remainSec)}）
            </Button>
          </div>
        ) : job && job.status === 'shredded' ? (
          <div className="vault-warn-box" role="status">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>原归档包（{job.id}）已随整户物理粉碎同步销毁失效。</span>
          </div>
        ) : null}

        <Button
          block
          kind={job && job.status === 'ready' && remainSec > 0 ? 'ghost' : 'primary'}
          loading={creating}
          onClick={() => void startExport()}
        >
          {job && job.status === 'ready' && remainSec > 0 ? '重新打包最新归档包' : '一键打包生成离线归档包'}
        </Button>

        <div className="vault-warn-box">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>
            安全提示：下载后的归档包已脱离社区一户一密加密库，请存放在个人加密硬盘中，切勿发往公共群聊；服务端临时包将在
            24 小时内自动清除。
          </span>
        </div>
      </section>

      {/* 粉碎完成不可逆墓碑回执 */}
      {shredReceipt && (
        <section className="vault-card vault-seal-ok" role="status">
          <div className="vault-title-icon">
            <CheckCircle2 size={22} aria-hidden="true" />
            <h3>整户物理粉碎已完成</h3>
          </div>
          <p>
            销毁机密证件 {shredReceipt.shredded_files} 份、历史导出临时包 {shredReceipt.shredded_exports}{' '}
            份；本户密钥盐已轮换至 <strong>v{shredReceipt.new_key_version}</strong>。
          </p>
          <small className="vault-meta-note">
            不可逆墓碑编号：{shredReceipt.tombstone_id} · 执行时间：{formatVaultTime(shredReceipt.shredded_at)}
          </small>
        </section>
      )}

      {/* FE-34：整户金库彻底物理粉碎高危区 */}
      <section className="vault-card vault-danger-zone">
        <div className="vault-title-icon danger">
          <Flame size={22} aria-hidden="true" />
          <h3>整户金库「彻底物理粉碎」</h3>
        </div>
        <p>
          采用密码学销毁（Crypto-Shredding）：同步删除全部私档密文、物理擦除私有存储桶对象与所有导出临时包，立即轮换本户主密钥盐并写入不可逆墓碑（即使冷备恢复也会自动重放擦除）。
        </p>
        <Button kind="danger" block type="button" onClick={() => setShredOpen(true)}>
          启动整户彻底物理粉碎…
        </Button>
      </section>

      {shredOpen && (
        <div className="vault-sheet-mask on">
          <button
            type="button"
            className="vault-sheet-backdrop"
            tabIndex={-1}
            aria-label="取消物理粉碎"
            onClick={() => !shredding && setShredOpen(false)}
          />
          <form
            className="vault-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="vault-shred-all-title"
            onSubmit={executeHouseholdShred}
          >
            <h3 id="vault-shred-all-title">高危确认：彻底物理粉碎整户私档</h3>
            <div className="vault-danger-banner">
              <ShieldAlert size={20} aria-hidden="true" />
              <span>
                将永久销毁：机密证件箱文件（{docCount}{' '}
                份）、最小急救与入户胶囊、全部在途应急链接及所有历史离线导出临时包，并轮换密钥盐。此操作不可撤销！
              </span>
            </div>

            <label className="vault-consent-check">
              <input type="checkbox" checked={shredChecked} onChange={(e) => setShredChecked(e.target.checked)} />
              <span>我已导出所需备份，知晓物理粉碎后社区后台与冷备均无法恢复</span>
            </label>

            <label htmlFor={wordInputId} className="vault-field">
              <span>请输入确认词「{CONFIRM_WORD}」解锁执行按钮</span>
              <input
                id={wordInputId}
                type="text"
                placeholder={`请输入：${CONFIRM_WORD}`}
                value={confirmInput}
                onChange={(e) => setConfirmInput(e.target.value)}
                required
              />
            </label>

            <div className="vault-sheet-btns">
              <Button kind="ghost" type="button" disabled={shredding} onClick={() => setShredOpen(false)}>
                取消
              </Button>
              <Button
                kind="danger"
                type="submit"
                loading={shredding}
                disabled={!shredChecked || confirmInput.trim() !== CONFIRM_WORD}
              >
                确认彻底物理粉碎
              </Button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

export default function ExportPage() {
  return (
    <div className="r-page vault-page">
      <NavBar title="离线归档与物理粉碎" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {tokenStore.get() ? (
            <ExportAndShredWorkspace />
          ) : (
            <section className="vault-card">
              <Empty>
                <b>请先登录居民账号</b>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/export`)}`}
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
