import { CalendarPlus, Check, ChevronDown, History, Sparkles } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, useToast } from '../../components';
import { AppleDatePicker, AppleSelect } from '../../components/ApplePickers';
import { sendToFamilyPlan } from '../../lib/link-bus';
import { dayText, getReport, getReports, type Report, type ReportBrief } from './api';
import { alignMetrics, calendarText, previousReports, validCalendarDay } from './follow-up';

export function ReportFollowUp({ report }: { report: Report }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [ready, setReady] = useState(false);
  const [doing, setDoing] = useState(false);
  const [day, setDay] = useState('');
  const [candidates, setCandidates] = useState<ReportBrief[]>();
  const [selected, setSelected] = useState('');
  const [earlier, setEarlier] = useState<Report>();
  const lock = useRef(false);
  const localToday = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const comparison = earlier ? alignMetrics(report.items, earlier.items) : [];
  const load = async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setDoing(true);
    try {
      await action();
    } catch (e) {
      toast(e instanceof Error ? e.message : '暂时无法查看历史报告', 'err');
    } finally {
      lock.current = false;
      setDoing(false);
    }
  };
  const download = () => {
    if (!validCalendarDay(day) || day < localToday) return;
    const uid = crypto.randomUUID?.() ?? `task-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const data = new Blob([calendarText(day, uid)], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'community-reminder.ics';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    toast('日历文件已发起下载，导入后才会出现在日历');
  };

  return (
    <section className={`r-card rp-fu-card${ready ? ' is-open' : ''}`}>
      <h3>核对原件与后续</h3>
      <p className="rp-fu-desc">
        AI 可能把数值、单位或参考范围读错。上传照片识别后会删除，请打开您手上的原件核对；就诊时带原件。
      </p>
      <button
        type="button"
        className={`rp-fu-toggle${ready ? ' is-on' : ''}`}
        aria-expanded={ready}
        onClick={() => setReady((v) => !v)}
      >
        <span className="rp-fu-tick" aria-hidden="true">
          <Check size={13} strokeWidth={3.1} />
        </span>
        <span className="rp-fu-toggle-tx">已核对指标名称、数值、单位和参考范围</span>
        <ChevronDown size={16} strokeWidth={2.2} className="rp-fu-chev" aria-hidden="true" />
      </button>

      <div className={`rp-fu-collapse${ready ? ' is-open' : ''}`} aria-hidden={!ready}>
        <div className="rp-fu-collapse-in">
          <div className="rp-fu-body">
            <p className="rp-fu-desc">
              如果已和医护人员约好复查日期，可以下载一份不含报告内容的日历待办。本页不代约、不发送通知。
            </p>
            <div className="rp-fu-field">
              <span>复查日期</span>
              <AppleDatePicker
                min={localToday}
                value={day}
                onChange={setDay}
                placeholder="选择复查日期"
                ariaLabel="复查日期"
              />
            </div>
            <div className="rp-fu-act-row">
              <button
                type="button"
                className="rp-fu-pill-btn"
                disabled={!validCalendarDay(day) || day < localToday}
                tabIndex={ready ? 0 : -1}
                onClick={download}
              >
                <CalendarPlus size={15} strokeWidth={2.1} aria-hidden="true" />
                <span>下载日历待办</span>
              </button>
              <button
                type="button"
                className="rp-fu-pill-btn is-dark"
                disabled={!validCalendarDay(day) || day < localToday}
                tabIndex={ready ? 0 : -1}
                onClick={() =>
                  sendToFamilyPlan(navigate, {
                    title: `${report.title} · 复查`,
                    planOn: day,
                    content:
                      report.rechecks.length > 0
                        ? `建议复查：${report.rechecks.map((c) => `${c.item}（${c.department}）`).join('、')}。请携带纸质原件。`
                        : `预约复查「${report.title}」，请携带纸质原件。`,
                    source: { kind: 'link', label: '报告解读', to: `/s/report/r/${report.id}` },
                  })
                }
              >
                <Sparkles size={15} strokeWidth={2.1} aria-hidden="true" />
                <span>同步到家庭规划</span>
              </button>
            </div>
            {report.report_date && (
              <button
                type="button"
                className="rp-fu-pill-btn is-full"
                disabled={doing && !candidates}
                tabIndex={ready ? 0 : -1}
                onClick={() =>
                  void load(async () => {
                    const history = await getReports(report.resident_id);
                    setCandidates(
                      history.person.id === report.resident_id ? previousReports(report, history.reports) : [],
                    );
                  })
                }
              >
                <History size={15} strokeWidth={2.1} aria-hidden="true" />
                <span>{doing && !candidates ? '正在查找旧报告…' : '查看可对比的旧报告'}</span>
              </button>
            )}
            {candidates?.length === 0 && (
              <p className="rp-fu-desc" role="status">
                没有同一人、同类型且日期更早的报告。
              </p>
            )}
            {!!candidates?.length && (
              <>
                <div className="rp-fu-field">
                  <span>选择旧报告</span>
                  <AppleSelect
                    disabled={doing}
                    value={selected}
                    ariaLabel="选择旧报告"
                    onChange={(next) => {
                      setEarlier(undefined);
                      setSelected(next);
                    }}
                    options={[
                      { value: '', label: '请选择' },
                      ...candidates.map((item) => ({
                        value: String(item.id),
                        label: `${dayText(item.report_date)} · ${item.title}`,
                      })),
                    ]}
                  />
                </div>
                <Button
                  block
                  disabled={!selected}
                  loading={doing && !!candidates}
                  onClick={() =>
                    void load(async () => {
                      const previous = await getReport(Number(selected));
                      if (previous.resident_id !== report.resident_id || !previousReports(report, [previous]).length) {
                        throw new Error('只能查看同一人的较早同类型报告');
                      }
                      setEarlier(previous);
                    })
                  }
                >
                  并排查看原始数值
                </Button>
              </>
            )}
            {earlier && (
              <>
                <p className="rp-fu-desc">
                  仅列两份报告中名称和单位一致、且各自只出现一次的项目。不同医院和检验方法的参考范围可能不同，不代表变好或变差。
                </p>
                {!comparison.length && (
                  <p className="rp-fu-desc" role="status">
                    没有可以安全并排展示的项目。
                  </p>
                )}
                {comparison.length > 0 && (
                  <ul className="rp-fu-cmp">
                    {comparison.map(({ item, old, key }) => (
                      <li key={key}>
                        <div className="rp-fu-cmp-name">{item.name}</div>
                        <div className="rp-fu-cmp-cols">
                          <div className="rp-fu-cmp-col is-old">
                            <span>旧报告</span>
                            <b>
                              {old.value} {old.unit}
                            </b>
                            <small>参考 {old.range || '未列出'}</small>
                          </div>
                          <div className="rp-fu-cmp-col">
                            <span>本次报告</span>
                            <b>
                              {item.value} {item.unit}
                            </b>
                            <small>参考 {item.range || '未列出'}</small>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
