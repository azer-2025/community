import { Bell, CalendarDays, Clock, MessageSquareQuote, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, deleteItem, getItem, getMeta, setDone, whenText } from '../api';
import { rise } from '../parts';

/** 事项详情（站内信提醒点进来也是这页）：时间、提醒、备注，勾做完、修改、删除。 */
export default function Detail() {
  const id = Number(useParams().id);
  const [item, reload, error] = useLoad(() => getItem(id), [id]);
  const [meta] = useLoad(getMeta);
  const [busy, setBusy] = useState('');
  const navigate = useNavigate();
  const toast = useToast();

  const toggle = async () => {
    if (!item) return;
    setBusy('done');
    try {
      await setDone(item.id, !item.done);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const remove = async () => {
    if (!item || !window.confirm(`删掉「${item.title}」？`)) return;
    setBusy('del');
    try {
      await deleteItem(item.id);
      toast('删掉了');
      navigate(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <div className="r-page as-page">
      <NavBar
        title="详情"
        right={
          item && (
            <Link to={`${BASE}/i/${item.id}/edit`} className="as-icon" aria-label="修改">
              <Pencil size={21} />
            </Link>
          )
        }
      />
      <div className="r-scroll as-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !item ? (
          <DetailSkeleton />
        ) : (
          <>
            <div className={`as-detail as-in${item.done ? ' done' : ''}`} style={rise(0)}>
              <span className={`as-kind big ${item.kind}`}>{item.kind_name}</span>
              <h2>{item.title}</h2>
              {item.done && <Pill tone="green">做完了</Pill>}
            </div>
            <div className="as-info as-in" style={rise(1)}>
              <div>
                <CalendarDays size={18} />
                <span>时间</span>
                <b>{item.day || item.time ? whenText(item) : '没定日子'}</b>
              </div>
              <div>
                <Bell size={18} />
                <span>提醒</span>
                <b>
                  {item.remind_before === null
                    ? '不提醒'
                    : `${meta?.remind_before[String(item.remind_before)] ?? ''}${item.reminded_at ? '（已提醒）' : item.remind_at ? '' : '（时间已过）'}`}
                </b>
              </div>
              {item.note && (
                <div>
                  <Clock size={18} />
                  <span>备注</span>
                  <b>{item.note}</b>
                </div>
              )}
              {item.said && (
                <div>
                  <MessageSquareQuote size={18} />
                  <span>原话</span>
                  <b>「{item.said}」</b>
                </div>
              )}
            </div>
            <p className="as-note">提醒发到居民端「消息」里。换手机登录同一个账号，这些事项都还在。</p>
          </>
        )}
      </div>
      {item && (
        <div className="as-bar">
          <Button kind="ghost" onClick={remove} loading={busy === 'del'} aria-label="删除">
            <Trash2 size={18} />
            删除
          </Button>
          <Button onClick={toggle} loading={busy === 'done'}>
            {item.done ? '标成没做完' : '做完了'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 详情骨架：类型标签、大标题，时间/提醒/备注/原话四行（图标、名称照常，内容换灰块） */
function DetailSkeleton() {
  return (
    <Skeleton>
      <div className="as-detail">
        <Sk w={46} h={24} r={12} className="as-sk-tint" />
        <Sk w="58%" h={30} r={8} style={{ margin: '2px 0' }} />
      </div>
      <div className="as-info">
        {(
          [
            [CalendarDays, '时间', 90],
            [Bell, '提醒', 160],
            [Clock, '备注', 110],
            [MessageSquareQuote, '原话', 220],
          ] as const
        ).map(([Icon, name, w]) => (
          <div key={name}>
            <Icon size={18} />
            <span>{name}</span>
            <Sk w={w} h={15} style={{ margin: '3px 0' }} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
