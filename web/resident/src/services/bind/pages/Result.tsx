import { Check, CircleAlert, Phone } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Pill, Sk, Skeleton } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { houseOptions, type ResidentOut } from '../api';
import { authQuery, FAMILY_PATH, familyQuery, loginDestination, safeNext } from '../flow';

export type ResultState = { ok: true; resident: ResidentOut } | { ok: false; message: string; locked: boolean };

const delay = (i: number) => ({ '--i': i }) as CSSProperties;

/**
 * 绑定结果（A3-16）：成功给房屋和身份，优先回到原访问深链或家人邀请，也可管理家人/去首页；
 * 对不上给中台的原话和物业电话（点了直接拨）。结果只在跳转时带过来，直接打开这一页回到填写页。
 */
export default function Result() {
  const navigate = useNavigate();
  const state = useLocation().state as ResultState | null;
  const [params] = useSearchParams();
  const inviteOnly = familyQuery(params.get('invite'));
  const query = authQuery(params);
  const nextTarget = safeNext(params.get('next'));
  const destination = loginDestination(params);
  const [phone, setPhone] = useState<string | null>(null);

  useEffect(() => {
    if (state && !state.ok) {
      let alive = true;
      setPhone(null);
      houseOptions()
        .then((r) => alive && setPhone(r.property_phone || ''))
        .catch(() => alive && setPhone(''));
      return () => {
        alive = false;
      };
    }
  }, [state]);

  if (!state) return <Navigate to={`/demo/account/${query}`} replace />;

  if (state.ok) {
    const { resident: me } = state;
    const hasCustomNext = !inviteOnly && !!nextTarget && nextTarget !== '/demo/' && nextTarget !== FAMILY_PATH;
    return (
      <div className="r-page bd-page">
        <BillsHeader title="绑定结果" leftIcon="close" onBack={() => navigate('/demo/', { replace: true })} />
        <div className="r-scroll bd-scroll bd-result">
          <div className="bd-badge ok">
            <Check size={40} strokeWidth={2.6} />
          </div>
          <h2 className="bd-in" style={delay(1)}>
            绑定成功
          </h2>
          <p className="bd-in bd-result-sub" style={delay(2)}>
            {me.name}，欢迎回家
          </p>
          <div className="bd-card bd-done bd-in" style={delay(3)}>
            <div className="bd-done-row">
              <span>房屋</span>
              <b>{me.house.address}</b>
            </div>
            <div className="bd-done-row">
              <span>身份</span>
              <Pill tone="blue">{me.relation}</Pill>
            </div>
            <div className="bd-done-row">
              <span>手机号</span>
              <b>{me.phone}</b>
            </div>
          </div>
        </div>
        <div className="bd-bar bd-bar-2">
          {hasCustomNext ? (
            <>
              <Button block onClick={() => navigate(destination, { replace: true })}>
                返回刚才的页面
              </Button>
              <Button block kind="ghost" onClick={() => navigate(FAMILY_PATH, { replace: true })}>
                管理家人
              </Button>
            </>
          ) : (
            <>
              <Button block onClick={() => navigate(`${FAMILY_PATH}${inviteOnly}`, { replace: true })}>
                {inviteOnly ? '继续确认家人邀请' : '管理家人'}
              </Button>
              {!inviteOnly && (
                <Button block kind="ghost" onClick={() => navigate('/demo/', { replace: true })}>
                  进入首页
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="r-page bd-page">
      <BillsHeader title="绑定结果" />
      <div className="r-scroll bd-scroll bd-result">
        <div className="bd-badge warn">
          <CircleAlert size={40} strokeWidth={2.4} />
        </div>
        <h2 className="bd-in" style={delay(1)}>
          {state.locked ? '先歇一会儿再试' : '没有核对上'}
        </h2>
        <p className="bd-in bd-result-sub" style={delay(2)}>
          {state.message}
        </p>
        <div className="bd-card bd-help bd-in" style={delay(3)}>
          <b>可能是这些原因</b>
          <ul>
            <li>姓名和物业登记的不一样，比如登记的是家里另一位</li>
            <li>手机号换过，物业那边还是旧号</li>
            <li>选错了楼栋、单元或房号</li>
            <li>刚入住，还没在物业登记</li>
          </ul>
        </div>
        {phone === null ? (
          <Skeleton>
            <div className="bd-card bd-call">
              <Sk w={44} h={44} r={22} />
              <span className="bd-sk-col">
                <Sk w={92} h={17} r={5} />
                <Sk w={164} h={15} r={4} />
              </span>
            </div>
          </Skeleton>
        ) : phone ? (
          <a className="bd-card bd-call bd-in" style={delay(4)} href={`tel:${phone.replace(/\s/g, '')}`}>
            <span className="bd-call-ic">
              <Phone size={20} />
            </span>
            <span>
              <b>联系物业</b>
              <small>{phone}，帮您核对或登记</small>
            </span>
          </a>
        ) : null}
      </div>
      <div className="bd-bar">
        <Button block kind={state.locked ? 'ghost' : 'primary'} onClick={() => navigate(-1)}>
          重新填写
        </Button>
      </div>
    </div>
  );
}
