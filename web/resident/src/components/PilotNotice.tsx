import { Building2, Clock, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api } from '../api/client';
import { Button } from './Button';

export interface PilotMeta {
  pilot_enabled?: boolean;
  pilot_message?: string;
  service_hours?: string;
  duty_phone?: string;
}

export interface PilotInfo {
  message: string;
  serviceHours: string;
  dutyPhone: string;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
}

/** 从接口 403 pilot_not_open 错误或返回体中的 pilot_enabled === false 提取非试点兜底信息 */
export function extractPilotInfo(error?: unknown, meta?: PilotMeta | null): PilotInfo | null {
  if (error instanceof ApiError && error.code === 'pilot_not_open') {
    const d = asRecord(error.detail);
    return {
      message: error.message || '您所在的楼栋暂未纳入本轮试点，目前正在分批逐步开放。',
      serviceHours:
        typeof d?.service_hours === 'string' && d.service_hours
          ? d.service_hours
          : '每日 08:00–20:00（紧急事项 24 小时值班）',
      dutyPhone: typeof d?.duty_phone === 'string' ? d.duty_phone : '',
    };
  }
  if (meta && meta.pilot_enabled === false) {
    return {
      message: meta.pilot_message || '您所在的楼栋暂未纳入本轮试点，目前正在分批逐步开放。',
      serviceHours: meta.service_hours || '每日 08:00–20:00（紧急事项 24 小时值班）',
      dutyPhone: meta.duty_phone ?? '',
    };
  }
  return null;
}

/** 非试点楼栋或服务未开放时的温和引导卡片（不报生硬 403，给清服务时段与值班电话直拨） */
export function PilotNotice({
  info,
  onRetry,
  homeTo = '/demo/',
}: {
  info: PilotInfo;
  onRetry?: () => void;
  homeTo?: string;
}) {
  const [fallbackPhone, setFallbackPhone] = useState('');
  const phone = info.dutyPhone || fallbackPhone;

  useEffect(() => {
    if (info.dutyPhone) return;
    let alive = true;
    api<{ property_phone?: string }>('/api/resident/houses/options')
      .then((r) => {
        if (alive && r.property_phone) setFallbackPhone(r.property_phone);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [info.dutyPhone]);

  return (
    <section className="r-card r-pilot" aria-label="试点开放说明">
      <div className="r-pilot-head">
        <span className="ap-sf-ic is-orange" aria-hidden="true">
          <Building2 size={18} strokeWidth={2.1} />
        </span>
        <div>
          <h2>本楼栋暂未开放试点</h2>
          <p>{info.message}</p>
        </div>
      </div>
      <div className="r-pilot-meta">
        <div className="r-pilot-row">
          <Clock size={18} aria-hidden="true" />
          <span>服务时段：{info.serviceHours}</span>
        </div>
        {phone && (
          <div className="r-pilot-row">
            <Phone size={18} aria-hidden="true" />
            <span>物业值班电话：{phone}</span>
          </div>
        )}
      </div>
      <div className="r-pilot-actions">
        {phone && (
          <a className="r-btn block" href={`tel:${phone.replace(/\s/g, '')}`}>
            <Phone size={18} aria-hidden="true" />
            拨打物业值班电话
          </a>
        )}
        {onRetry && (
          <Button kind="ghost" block onClick={onRetry}>
            重新检查开放状态
          </Button>
        )}
        <Link className="r-btn ghost block" to={homeTo}>
          返回社区首页
        </Link>
      </div>
    </section>
  );
}
