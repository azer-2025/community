import { Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, cnToday, getToday, type Item, parseSay, setDone, weekName } from '../api';
import { ItemRow, ItemRowSk, rise } from '../parts';

const EXAMPLES = ['明天下午三点带妈妈去医院', '每晚八点提醒我给爸爸打视频', '周五前交社保材料'];

/** 首页：一句话添加、今天的日程和提醒、今日待办、接下来几天。 */
export default function Home() {
  const [data, reload, error] = useLoad(getToday);
  const [say, setSay] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const today = cnToday();

  const submit = async () => {
    if (!say.trim()) return;
    setBusy(true);
    try {
      const draft = await parseSay(say.trim());
      navigate(`${BASE}/new`, { state: { draft } });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (item: Item) => {
    try {
      await setDone(item.id, !item.done);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const [, m, d] = today.split('-').map(Number);
  return (
    <div className="r-page as-page">
      <NavBar
        title="私人助理"
        right={
          <Link to={`${BASE}/new`} className="as-icon" aria-label="手动添加">
            <Plus size={24} strokeWidth={1.9} />
          </Link>
        }
      />
      <div className="r-scroll as-scroll flat">
        <div className="as-hero as-in" style={rise(0)}>
          <small>
            {m}月{d}日 {weekName(today)}
          </small>
          <h2>说一句，帮您记下来</h2>
          <p>日程、提醒、待办都行，到点在「消息」里提醒您；换手机登录也都在。</p>
          <div className="as-say">
            <textarea
              value={say}
              onChange={(e) => setSay(e.target.value)}
              placeholder="比如：明天下午三点带妈妈去医院"
              maxLength={200}
              rows={2}
              aria-label="一句话添加"
            />
            <Button onClick={submit} loading={busy} disabled={!say.trim()} className="as-say-go">
              <Sparkles size={18} />
              {busy ? '整理中' : '帮我记'}
            </Button>
          </div>
          <div className="as-examples">
            {EXAMPLES.map((t) => (
              <button type="button" key={t} onClick={() => setSay(t)}>
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="as-tiles as-in" style={rise(1)}>
          <Link to={`${BASE}/cal`}>
            <Emoji e="📅" size={21} tile={40} color="#3370ff" />
            日历
          </Link>
          <Link to={`${BASE}/todos`}>
            <Emoji e="📝" size={21} tile={40} color="#ff8a3d" />
            全部待办
          </Link>
          <Link to={`${BASE}/draft`}>
            <Emoji e="✉️" size={21} tile={40} color="#34c759" />
            起草消息
          </Link>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <>
            <div className="as-sec as-in" style={rise(2)}>
              <h3>
                今天的安排<em>{data.schedule.length}</em>
              </h3>
            </div>
            {data.schedule.length ? (
              <div className="as-list">
                {data.schedule.map((it, k) => (
                  <ItemRow key={it.id} item={it} i={3 + k} onToggle={it.kind === 'reminder' ? toggle : undefined} />
                ))}
              </div>
            ) : (
              <p className="as-blank">今天没有日程，轻松一天～</p>
            )}

            <div className="as-sec as-in" style={rise(4)}>
              <h3>
                今日待办<em>{data.todos.length}</em>
              </h3>
              <Link to={`${BASE}/new?kind=todo`}>加一条</Link>
            </div>
            {data.todos.length || data.done.length ? (
              <div className="as-list">
                {data.todos.map((it, k) => (
                  <ItemRow key={it.id} item={it} i={5 + k} onToggle={toggle} />
                ))}
                {data.done.map((it, k) => (
                  <ItemRow key={it.id} item={it} i={5 + data.todos.length + k} onToggle={toggle} />
                ))}
              </div>
            ) : (
              <p className="as-blank">没有待办，都做完啦</p>
            )}

            {data.upcoming.length > 0 && (
              <>
                <div className="as-sec as-in" style={rise(6)}>
                  <h3>接下来</h3>
                  <Link to={`${BASE}/cal`}>看日历</Link>
                </div>
                <div className="as-list">
                  {data.upcoming.map((it, k) => (
                    <ItemRow key={it.id} item={it} i={7 + k} />
                  ))}
                </div>
              </>
            )}
            <p className="as-note">
              <Emoji e="🎤" size={14} /> 在输入法里点话筒就能用说的。AI 整理的内容会先给您看，确认了才保存。
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** 首页下半截的骨架（上面的说一句卡、三个入口不等数据照常）：「今天的安排」两条、「今日待办」两条，标题照常、条数换灰块 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <div className="as-sec">
        <h3>今天的安排</h3>
      </div>
      <div className="as-list">
        <ItemRowSk title="56%" note="34%" />
        <ItemRowSk check title="40%" note="44%" />
      </div>
      <div className="as-sec">
        <h3>今日待办</h3>
        <Sk w={45} h={15} className="as-sk-tint" />
      </div>
      <div className="as-list">
        <ItemRowSk check todo title="44%" note="40%" />
        <ItemRowSk check todo title="52%" />
      </div>
    </Skeleton>
  );
}
