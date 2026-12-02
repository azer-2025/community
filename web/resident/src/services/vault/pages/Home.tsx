import {
  Archive,
  ArrowRight,
  ClipboardCheck,
  FileLock2,
  HeartPulse,
  LockKeyhole,
  Scale,
  ScrollText,
  ShieldAlert,
} from 'lucide-react';
import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { Empty, ErrorState, extractPilotInfo, NavBar, Pill, PilotNotice, Sk, Skeleton } from '../../../components';
import { formatVaultTime, getVaultCapsule, useVaultLoad, VAULT_BASE, VAULT_LOGIN_PATH } from '../api';

function VaultHomeSkeleton() {
  return (
    <Skeleton>
      <div className="vault-card vault-sk-stack">
        <Sk w="58%" h={22} r={999} />
        <Sk w="92%" h={18} r={6} />
        <Sk w="74%" h={18} r={6} />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="vault-card vault-sk-stack">
          <Sk w="48%" h={24} r={8} />
          <Sk w="86%" h={17} r={6} />
          <Sk w="100%" h={46} r={12} />
        </div>
      ))}
    </Skeleton>
  );
}

function VaultOverview() {
  const load = useCallback((signal: AbortSignal) => getVaultCapsule(undefined, signal), []);
  const { data, error, errorObj, reload } = useVaultLoad(load);
  const pilot = extractPilotInfo(errorObj, data);

  if (pilot) return <PilotNotice info={pilot} onRetry={reload} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <VaultHomeSkeleton />;

  const cap = data.capsule;

  return (
    <>
      <section className="vault-card vault-trust-hero">
        <div className="vault-badge-row">
          <span className="vault-trust-badge">
            <LockKeyhole size={15} aria-hidden="true" />
            一户一密信封加密 · 数据不出社区院墙
          </span>
          <small>密钥 v{data.key_version}</small>
        </div>
        <h2>{data.house_label} · 家庭私档与数据主权</h2>
        <p>
          所有急救摘要与机密证件均经本户独立密钥（{data.encryption_label}
          ）加密存放于社区本地库；每一次授权查看均写入防篡改哈希链，随时可导出或彻底物理粉碎。
        </p>
      </section>

      {/* 1. 最小急救与入户胶囊 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <ShieldAlert size={22} aria-hidden="true" />
            <h3>最小急救与入户胶囊</h3>
          </div>
          <Pill tone={data.consented ? 'green' : 'orange'}>
            {data.consented ? '已单独同意并启用' : '待签署单独同意'}
          </Pill>
        </div>
        {data.consented && cap ? (
          <div className="vault-summary-box">
            <p>
              <strong>血型：</strong>
              {cap.blood_type || '未填写'}
              {' · '}
              <strong>严重过敏：</strong>
              {cap.allergies.length > 0
                ? cap.allergies.join('、')
                : cap.no_known_allergy
                  ? '确认无已知药物过敏'
                  : '待补充'}
            </p>
            {data.confirmed_at && <small>最后核对确认：{formatVaultTime(data.confirmed_at)}</small>}
          </div>
        ) : (
          <p>登记血型、严重过敏原、体内植入物与应急入户指引，支持本地算力拍病历提取草稿。</p>
        )}
        <Link className="r-btn primary block" to={`${VAULT_BASE}/capsule`}>
          {data.consented ? '管理急救与入户胶囊' : '阅读同意书并建卡'}
        </Link>
      </section>

      {/* 2. 家庭机密证件箱 */}
      <section className="vault-card">
        <div className="vault-head-row">
          <div className="vault-title-icon">
            <FileLock2 size={22} aria-hidden="true" />
            <h3>家庭机密证件箱</h3>
          </div>
          <Pill tone="blue">2 GB 专享</Pill>
        </div>
        <p>
          分类加密存放房产租赁合同、户口身份证明、保单与水电保修卡；支持独立二次口令锁与流式解密预览，与物业工单及应急呼救
          100% 物理隔离。
        </p>
        <Link className="r-btn ghost block" to={`${VAULT_BASE}/box`}>
          进入机密证件箱
        </Link>
      </section>

      {/* 3. 主权透明导航入口组 */}
      <div className="vault-nav-list">
        <Link className="vault-link" to={`${VAULT_BASE}/ledger`}>
          <ScrollText size={20} aria-hidden="true" />
          <span>全链路隐私透明账本（SHA-256 自检）</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="vault-link" to={`${VAULT_BASE}/rights`}>
          <Scale size={20} aria-hidden="true" />
          <span>隐私告知与查阅 / 更正 / 删除权利受理</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="vault-link" to={`${VAULT_BASE}/export`}>
          <Archive size={20} aria-hidden="true" />
          <span>导出离线归档包 / 彻底物理粉碎</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="vault-link muted" to={`${VAULT_BASE}/receipts`}>
          <ClipboardCheck size={20} aria-hidden="true" />
          <span>应急调阅回执（{data.receipts.length} 条）</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <Link className="vault-link muted" to="/demo/elder/">
          <HeartPulse size={20} aria-hidden="true" />
          <span>前往银发守护（呼救与报平安）</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </div>
    </>
  );
}

export default function VaultHome() {
  return (
    <div className="r-page vault-page">
      <NavBar title="家庭私档" />
      <div className="r-scroll">
        <div className="vault-wrap">
          {tokenStore.get() ? (
            <VaultOverview />
          ) : (
            <section className="vault-card">
              <Empty>
                <b>登录后开启家庭私档</b>
                <p>实名绑定本社区房屋后，可加密管理急救胶囊、机密证件箱与全链路隐私透明账本。</p>
              </Empty>
              <Link
                className="r-btn primary block"
                to={`${VAULT_LOGIN_PATH}?next=${encodeURIComponent(`${VAULT_BASE}/`)}`}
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
