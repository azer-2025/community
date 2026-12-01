import { Check, CircleAlert, Phone } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, NavBar, Pill } from '../../../components';
import { houseOptions, type ResidentOut } from '../api';
import { FAMILY_PATH, familyQuery } from '../flow';

export type ResultState = { ok: true; resident: ResidentOut } | { ok: false; message: string; locked: boolean };

const delay = (i: number) => ({ '--i': i }) as CSSProperties;

/**
 * 绑定结果（A3-16）：成功给房屋和身份，去首页或再添一套；对不上给中台的原话和物业电话（点了直接拨）。
 * 结果只在跳转时带过来，直接打开这一页回到填写页。
 */
export default function Result() {
  const navigate = useNavigate();
  const state = useLocation().state as ResultState | null;
  const [params] = useSearchParams();
  const query = familyQuery(params.get('invite'));
  const [phone, setPhone] = useState('');

  useEffect(() => {
    if (state && !state.ok) {
      houseOptions()
        .then((r) => setPhone(r.property_phone))
        .catch(() => setPhone(''));
    }
  }, [state]);

  if (!state) return <Navigate to={`/demo/account/${query}`} replace />;

  if (state.ok) {
    const { resident: me } = state;
    return (
      <div className="r-page bd-page">
        <NavBar title="绑定结果" back={false} />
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
          <Button block onClick={() => navigate(`${FAMILY_PATH}${query}`, { replace: true })}>
            {query ? '继续确认家人邀请' : '管理家人'}
          </Button>
          {!query && (
            <Button block kind="ghost" onClick={() => navigate('/', { replace: true })}>
              进入首页
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="r-page bd-page">
      <NavBar title="绑定结果" />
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
        {phone && (
          <a className="bd-card bd-call bd-in" style={delay(4)} href={`tel:${phone.replace(/\s/g, '')}`}>
            <span className="bd-call-ic">
              <Phone size={20} />
            </span>
            <span>
              <b>联系物业</b>
              <small>{phone}，帮您核对或登记</small>
            </span>
          </a>
        )}
      </div>
      <div className="bd-bar">
        <Button block kind={state.locked ? 'ghost' : 'primary'} onClick={() => navigate(-1)}>
          重新填写
        </Button>
      </div>
    </div>
  );
}
