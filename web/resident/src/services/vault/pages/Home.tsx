import { ArrowRight, ClipboardCheck, HeartPulse, LockKeyhole, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { tokenStore } from '../../../api/client';
import { Empty, ErrorState, extractPilotInfo, NavBar, Pill, PilotNotice, Sk, Skeleton } from '../../../components';
import { formatVaultTime, getVaultCapsule, useVaultLoad, VAULT_BASE, VAULT_LOGIN_PATH } from '../api';

function VaultHomeSkeleton() {
  return (
    <Skeleton>
      <div className="vt-card vt-sk-stack">
        <Sk w="58%" h={22} r={999} />
        <Sk w="92%" h={18} r={6} />
        <Sk w="74%" h={18} r={6} />
      </div>
      <div className="vt-card vt-sk-stack">
        <Sk w="48%" h={24} r={8} />
        <Sk w="86%" h={17} r={6} />
        <Sk w="100%" h={48} r={12} />
      </div>
      <div className="vt-card vt-sk-stack">
        <Sk w="44%" h={22} r={8} />
        <Sk w="76%" h={16} r={6} />
      </div>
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
  const latestReceipt = data.receipts[0] ?? null;

  return (
    <>
      <section className="vt-card vt-trust-hero">
        <div className="vt-badge-row">
          <span className="vt-trust-badge">
            <LockKeyhole size={15} aria-hidden="true" />
            一户一密信封加密 · 数据不出社区院墙
          </span>
          <small>密钥 v{data.key_version}</small>
        </div>
        <h2>{data.house_label} · 家庭私档金库</h2>
        <p>
          所有医疗急救摘要均经本户独立密钥（{data.encryption_label}
          ）加密存放于社区院内服务器；平时物业与外人不可见，仅危急呼救按规受控调阅。
        </p>
      </section>

      <section className="vt-card">
        <div className="vt-head-row">
          <div className="vt-title-icon">
            <ShieldAlert size={22} aria-hidden="true" />
            <h3>最小急救与入户胶囊</h3>
          </div>
          <Pill tone={data.consented ? 'green' : 'orange'}>
            {data.consented ? '已单独同意并启用' : '待签署单独同意'}
          </Pill>
        </div>

        {data.consented && cap ? (
          <div className="vt-summary-box">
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
          <p>
            登记血型、严重药物过敏原、体内植入物、急救药位置与应急入户指引；支持用社区本地算力拍摄出院单生成待确认草稿。
          </p>
        )}

        <Link className="r-btn primary block" to={`${VAULT_BASE}/capsule`}>
          {data.consented ? '查看或修改急救胶囊' : '阅读同意书并建卡'}
        </Link>
      </section>

      <section className="vt-card">
        <div className="vt-head-row">
          <div className="vt-title-icon">
            <ClipboardCheck size={22} aria-hidden="true" />
            <h3>应急调阅留痕回执</h3>
          </div>
          <Pill tone={data.receipts.length > 0 ? 'blue' : 'gray'}>
            {data.receipts.length > 0 ? `${data.receipts.length} 条记录` : '暂无调阅'}
          </Pill>
        </div>

        {latestReceipt ? (
          <p>
            最近一次：{formatVaultTime(latestReceipt.viewed_at)} · {latestReceipt.viewer_name}（
            {latestReceipt.alert_kind_name}）
          </p>
        ) : (
          <p>每一次现场应急调阅都会完整记录调阅人、获准字段与自动销毁时间，并向本人及家属回告。</p>
        )}

        <Link className="vt-link muted" to={`${VAULT_BASE}/receipts`}>
          <ShieldCheck size={19} aria-hidden="true" />
          <span>查看全部应急调阅回执</span>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
      </section>

      <Link className="vt-link" to="/demo/elder/">
        <HeartPulse size={20} aria-hidden="true" />
        <span>前往银发守护（一键呼救与每日报平安）</span>
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
    </>
  );
}

export default function VaultHome() {
  return (
    <div className="r-page vt-page">
      <NavBar title="家庭私档" />
      <div className="r-scroll">
        <div className="vt-wrap">
          {tokenStore.get() ? (
            <VaultOverview />
          ) : (
            <section className="vt-card">
              <Empty>
                <b>登录后开启家庭私档</b>
                <p>实名绑定本社区房屋后，可加密管理最小急救卡与应急调阅记录。</p>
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
