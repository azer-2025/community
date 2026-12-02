import { AlertOctagon, CheckCircle2, Link2, ScrollText, ShieldCheck } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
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
  formatVaultTime,
  getVaultLedger,
  LEDGER_FILTERS,
  type LedgerCategory,
  useVaultLoad,
  VAULT_BASE,
  VAULT_LOGIN_PATH,
  type VaultLedgerItem,
  type VaultLedgerVerifyResult,
  verifyVaultLedger,
} from '../api';

const CATEGORY_TAG: Record<
  VaultLedgerItem['category'],
  { label: string; tone: 'blue' | 'orange' | 'green' | 'red' | 'gray' }
> = {
  family: { label: '家人查看', tone: 'blue' },
  emergency: { label: '应急调阅', tone: 'red' },
  doctor: { label: '家庭医生', tone: 'green' },
  agent: { label: 'AI 管家', tone: 'orange' },
  sovereignty: { label: '主权操作', tone: 'gray' },
};

function LedgerSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="58%" h={22} r={8} />
        <Sk w="90%" h={16} r={6} />
        <Sk w="100%" h={46} r={12} />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="vault-card vault-sk-stack">
          <Sk w="46%" h={20} r={6} />
          <Sk w="84%" h={17} r={6} />
          <Sk w="66%" h={15} r={6} />
        </div>
      ))}
    </Skeleton>
  );
}

function LedgerContent() {
  const toast = useToast();
  const [category, setCategory] = useState<LedgerCategory>('all');
  const [cursor, setCursor] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyRes, setVerifyRes] = useState<VaultLedgerVerifyResult | null>(null);

  const load = useCallback((signal: AbortSignal) => getVaultLedger(category, cursor, signal), [category, cursor]);
  const { data, error, errorObj, reload } = useVaultLoad(load);
  const pilot = extractPilotInfo(errorObj, data);

  const runVerify = async () => {
    if (verifying) return;
    setVerifying(true);
    try {
      const res = await verifyVaultLedger();
      setVerifyRes(res);
      toast(res.valid ? 'SHA-256 哈希链完整性核验通过' : '发现哈希链异常，请立即核查', res.valid ? undefined : 'err');
    } catch (err) {
      toast(err instanceof Error ? err.message : '校验失败，请重试', 'err');
    } finally {
      setVerifying(false);
    }
  };

  if (pilot) return <PilotNotice info={pilot} onRetry={reload} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <LedgerSkeleton />;

  return (
    <>
      {/* FE-31：一键校验防篡改哈希链交互卡片 */}
      <section className={`vault-card ${verifyRes ? (verifyRes.valid ? 'vault-seal-ok' : 'vault-seal-bad') : ''}`}>
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <ShieldCheck size={22} aria-hidden="true" />
            <h2>防篡改 SHA-256 哈希链自检</h2>
          </div>
          {verifyRes && (
            <Pill tone={verifyRes.valid ? 'green' : 'red'}>
              {verifyRes.valid ? '可信印章 · 无删改' : '链条异常告警'}
            </Pill>
          )}
        </div>

        <p>
          本户每一笔敏感查看与授权变更在落库瞬间即与上一笔记录串联计算 SHA-256
          指纹；任何删尾、插入或偷改历史记录都会导致哈希链断裂。
        </p>

        {verifyRes && (
          <div className="vault-seal-detail" role="status">
            <div className="vault-title-icon">
              {verifyRes.valid ? (
                <CheckCircle2 size={20} aria-hidden="true" />
              ) : (
                <AlertOctagon size={20} aria-hidden="true" />
              )}
              <strong>{verifyRes.message}</strong>
            </div>
            <small>
              首节点 #{verifyRes.head_hash.slice(0, 10)}… · 尾节点 #{verifyRes.tail_hash.slice(0, 10)}… · 核验于{' '}
              {formatVaultTime(verifyRes.verified_at)}
            </small>
          </div>
        )}

        <Button block kind={verifyRes ? 'ghost' : 'primary'} loading={verifying} onClick={() => void runVerify()}>
          <Link2 size={18} aria-hidden="true" />
          {verifyRes ? '重新核验防篡改哈希链' : '一键校验防篡改哈希链'}
        </Button>
      </section>

      {/* FE-30：筛选胶囊 */}
      <div className="vault-chip-row" role="tablist" aria-label="按访问角色筛选账本">
        {LEDGER_FILTERS.map((f) => {
          const active = category === f.key;
          return (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`vault-tag-chip${active ? ' on' : ''}`}
              onClick={() => {
                setCategory(f.key);
                setCursor(null);
              }}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* 大白话时间线列表 */}
      {data.items.length === 0 ? (
        <Empty>
          <b>当前筛选暂无访问记录</b>
          <p>跨户家人、应急响应员、签约家庭医生或 AI 管家的每一次敏感读取都会在此透明公示。</p>
        </Empty>
      ) : (
        <ul className="vault-ledger-list">
          {data.items.map((item) => {
            const tag = CATEGORY_TAG[item.category] ?? CATEGORY_TAG.family;
            return (
              <li key={item.id} className="vault-card vault-ledger-card">
                <div className="vault-head-row">
                  <Pill tone={tag.tone}>{tag.label}</Pill>
                  <time className="vault-meta-note" dateTime={item.at}>
                    {formatVaultTime(item.at)}
                  </time>
                </div>
                <p className="vault-ledger-who">
                  <strong>谁：</strong>
                  {item.actor_label}
                </p>
                <p>
                  <strong>因为什么事：</strong>
                  {item.reason_label}
                </p>
                <p>
                  <strong>涉及哪类信息：</strong>
                  {item.scope_label}
                </p>
                {item.entry_hash && (
                  <small className="vault-hash-pill">
                    <ScrollText size={13} aria-hidden="true" />
                    链指纹 #{item.entry_hash.slice(0, 10)}…{item.entry_hash.slice(-6)}
                  </small>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="vault-action-row">
        {cursor && (
          <Button kind="ghost" type="button" onClick={() => setCursor(null)}>
            回到最新一页
          </Button>
        )}
        {data.next_cursor && (
          <Button kind="ghost" type="button" onClick={() => setCursor(data.next_cursor)}>
            查看更早记录
          </Button>
        )}
      </div>
    </>
  );
}

export default function LedgerPage() {
  return (
    <div className="r-page vault-page">
      <NavBar title="隐私透明账本" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {tokenStore.get() ? (
            <LedgerContent />
          ) : (
            <section className="vault-card">
              <Empty>
                <b>登录后查看本户隐私透明账本</b>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/ledger`)}`}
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
