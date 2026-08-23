import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { archiveV2Account, createV2Account, getAccounts, getAutoSyncStatus, getDashboardSummary, getDashboardTrend, getV2Tasks, getV2Videos, launchV2Login, runV2Sync, syncV2Account } from "../api";
import type { AccountSummary, AutoSyncStatus, DashboardSummary, DashboardTrend, DailyEstimateSummary, TaskVideoRow, VideoPlayGrowthRow } from "../types";
import { LoginStatusBadge, StatusBadge } from "./StatusBadge";
import { formatCompactMoney, formatDateTime, formatMoney, formatNumber, formatSignedMoney, formatSignedNumber, getShanghaiDate } from "./format";
import { getTrendAxisTicks, getTrendBarHeight } from "./trendChart";
import { nextVideoSort, sortVideoRows, type VideoSort, type VideoSortKey } from "../videoSorting";
import { groupTaskRows } from "../taskGrouping";
import "./v1.css";

type PageId = "dashboard" | "accounts" | "tasks" | "videos" | "analytics";

type DataState = {
  accounts: AccountSummary[];
  rows: TaskVideoRow[];
  videos: VideoPlayGrowthRow[];
  summary: DailyEstimateSummary | null;
  dashboard: DashboardSummary | null;
  sync: AutoSyncStatus | null;
};

const navigation: Array<{ id: PageId; label: string }> = [
  { id: "dashboard", label: "总览" },
  { id: "accounts", label: "账号" },
  { id: "tasks", label: "任务" },
  { id: "videos", label: "视频" },
  { id: "analytics", label: "历史分析" }
];

const pageTitles: Record<PageId, string> = {
  dashboard: "每日经营总览",
  accounts: "账号运营",
  tasks: "任务分析",
  videos: "视频明细",
  analytics: "历史分析"
};

function getTaskEstimate(row: TaskVideoRow): number | null {
  return row.missionEstimatedAmount ?? row.predictedAmount;
}

function getFreshness(lastSyncAt: string | null): { label: string; tone: "good" | "warn" | "danger" } {
  if (!lastSyncAt) {
    return { label: "未同步", tone: "danger" };
  }

  const elapsed = Date.now() - new Date(lastSyncAt).getTime();
  if (elapsed <= 2 * 60 * 60 * 1000) {
    return { label: "新鲜", tone: "good" };
  }
  if (elapsed <= 24 * 60 * 60 * 1000) {
    return { label: "待更新", tone: "warn" };
  }
  return { label: "已过期", tone: "danger" };
}

function Metric({ label, value, caption, tone = "default", prominent = false }: { label: string; value: string; caption: string; tone?: "default" | "positive" | "negative"; prominent?: boolean }) {
  return (
    <article className={`v1-metric v1-metric-${tone}${prominent ? " v1-metric-prominent" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{caption}</small>
    </article>
  );
}

function AccountStatusMetric({ activeValue, activeCaption, pendingValue, pendingCaption, pendingTone }: {
  activeValue: string;
  activeCaption: string;
  pendingValue: string;
  pendingCaption: string;
  pendingTone: "positive" | "negative";
}) {
  return (
    <article className="v1-metric v1-account-metric" aria-label="账号状态">
      <div className="v1-account-metric-row">
        <div>
          <span>活跃账号</span>
          <strong>{activeValue}</strong>
        </div>
        <small>{activeCaption}</small>
      </div>
      <div className={`v1-account-metric-row v1-account-metric-row-${pendingTone}`}>
        <div>
          <span>待处理账号</span>
          <strong>{pendingValue}</strong>
        </div>
        <small>{pendingCaption}</small>
      </div>
    </article>
  );
}

function EmptyState({ title }: { title: string }) {
  return <div className="v1-empty">{title}</div>;
}

function LoadingState() {
  return (
    <div className="v1-loading-state" aria-label="正在加载数据">
      <div className="v1-skeleton-grid">
        {Array.from({ length: 6 }, (_, index) => <div className="v1-skeleton-metric" key={index} />)}
      </div>
      <div className="v1-skeleton-panel"><span /><span /><span /><span /></div>
    </div>
  );
}

export default function AppShell() {
  const [page, setPage] = useState<PageId>("dashboard");
  const [data, setData] = useState<DataState>({ accounts: [], rows: [], videos: [], summary: null, dashboard: null, sync: null });
  const [selectedTask, setSelectedTask] = useState<TaskVideoRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const [accounts, rows, videos, dashboard, sync] = await Promise.all([
        getAccounts(),
        getV2Tasks(),
        getV2Videos(),
        getDashboardSummary(),
        getAutoSyncStatus()
      ]);
      const summary: DailyEstimateSummary = {
        yesterdayEstimatedTotal: dashboard.yesterdayFinalEstimatedTotal,
        todayEstimatedTotal: dashboard.realtimeEstimatedTotal,
        dailyIncrease: dashboard.dailyIncrease,
        snapshotDate: dashboard.snapshotDate,
        expectedAccountCount: dashboard.snapshot.expectedAccountCount,
        freshAccountCount: dashboard.snapshot.freshAccountCount,
        carriedForwardAccountCount: dashboard.snapshot.carriedForwardAccountCount,
        missingAccountCount: dashboard.snapshot.missingAccountCount,
        isComplete: dashboard.snapshot.isComplete
      };
      setData({ accounts, rows, videos, summary, dashboard, sync });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "数据加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  useEffect(() => {
    if (!data.accounts.some((account) => account.isSyncing)) {
      return;
    }

    const timer = window.setInterval(() => {
      void refresh();
    }, 2000);

    return () => window.clearInterval(timer);
  }, [data.accounts]);

  const insights = useMemo(() => {
    const today = getShanghaiDate(new Date());
    const activeAccounts = data.accounts.filter((account) => account.loginStatus === "active").length;
    const exceptions = data.dashboard
      ? data.dashboard.accounts.exceptions
      : data.accounts
        .filter((account) => account.lastError || account.loginStatus !== "active")
        .map((account) => ({ accountId: account.id, displayName: account.displayName, message: account.lastError, lastSyncAt: account.lastSyncAt }));
    const staleAccounts = data.accounts.filter((account) => getFreshness(account.lastSyncAt).tone !== "good");
    const publishedToday = data.rows.filter((row) => row.publishedAt && getShanghaiDate(row.publishedAt) === today).length;
    const rankedTasks = [...data.rows].sort((left, right) => (right.todayPredictedDelta ?? -Infinity) - (left.todayPredictedDelta ?? -Infinity));
    const lastSyncAt = data.dashboard?.updatedAt ?? data.accounts.reduce<string | null>((latest, account) => {
      if (!account.lastSyncAt || (latest && latest >= account.lastSyncAt)) {
        return latest;
      }
      return account.lastSyncAt;
    }, null);

    return { activeAccounts, exceptions, staleAccounts, publishedToday, rankedTasks, lastSyncAt };
  }, [data]);

  const summary = data.summary;
  const deltaTone = (summary?.dailyIncrease ?? 0) < 0 ? "negative" : "positive";
  const drawerTask = selectedTask;

  return (
    <div className="v1-app">
      <aside className="v1-sidebar" aria-label="主导航">
        <div className="v1-brand">
          <span>DY</span>
          <div>
            <strong>星图驾驶舱</strong>
            <small>v1 开发版</small>
          </div>
        </div>
        <nav>
          {navigation.map((item) => (
            <button
              type="button"
              className={page === item.id ? "v1-nav-item active" : "v1-nav-item"}
              key={item.id}
              onClick={() => setPage(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="v1-sidebar-footer">
          <span>数据日期</span>
          <strong>{getShanghaiDate(new Date())}</strong>
        </div>
      </aside>

      <main className="v1-main">
        <header className="v1-topbar">
          <div>
            <p>抖音星图经营驾驶舱</p>
            <h1>{pageTitles[page]}</h1>
          </div>
          <div className="v1-topbar-actions">
            <span className="v1-last-updated">更新于 {formatDateTime(insights.lastSyncAt)}</span>
            <button type="button" className="v1-refresh" onClick={() => void refresh()} disabled={loading}>
              {loading ? "更新中" : "刷新"}
            </button>
          </div>
        </header>

        {error ? <div className="v1-alert" role="alert">{error}</div> : null}
        <div className="v1-workspace">
          <section className="v1-content" aria-busy={loading}>
            {loading && data.accounts.length === 0 ? <LoadingState /> : <>
            {page === "dashboard" ? (
              <>
                <div className="v1-metric-grid">
                  <Metric label="今日实时预估" value={formatMoney(summary?.todayEstimatedTotal)} caption="实时" prominent />
                  <Metric label="昨日最终预估" value={formatMoney(summary?.yesterdayEstimatedTotal)} caption="昨日已结算" />
                  <Metric label="今日增量" value={formatSignedMoney(summary?.dailyIncrease)} caption={summary?.isComplete ? "实时对昨日已结算" : "待补全"} tone={deltaTone} />
                  <Metric
                    label="今日新增播放量"
                    value={formatSignedNumber(data.dashboard?.dailyPlayGrowth)}
                    caption={`${data.dashboard?.dailyPlayGrowthCoverage.eligibleVideos ?? 0} / ${data.dashboard?.dailyPlayGrowthCoverage.totalVideos ?? 0} 个视频可计算`}
                    tone={(data.dashboard?.dailyPlayGrowth ?? 0) < 0 ? "negative" : "positive"}
                  />
                  <Metric label="今日已发布视频" value={formatNumber(insights.publishedToday)} caption="按上海日期" />
                  <AccountStatusMetric
                    activeValue={formatNumber(data.dashboard?.accounts.activeCount ?? insights.activeAccounts)}
                    activeCaption={`${formatNumber(data.accounts.length)} 个账号`}
                    pendingValue={formatNumber(data.dashboard?.accounts.pendingSyncCount ?? insights.exceptions.length)}
                    pendingCaption={summary?.isComplete ? "数据完整" : "快照待补全"}
                    pendingTone={insights.exceptions.length ? "negative" : "positive"}
                  />
                </div>

                <div className="v1-section-header">
                  <div>
                    <h2>需要处理</h2>
                    <span>登录、同步和数据完整度</span>
                  </div>
                  <StatusBadge label={summary?.isComplete ? "快照完整" : "待补全"} tone={summary?.isComplete ? "good" : "warn"} />
                </div>
                {insights.exceptions.length === 0 && insights.staleAccounts.length === 0 ? (
                  <EmptyState title="当前没有待处理账号" />
                ) : (
                  <div className="v1-queue">
                    {[...insights.exceptions.map((account) => ({ id: account.accountId, displayName: account.displayName, lastError: account.message, lastSyncAt: account.lastSyncAt })), ...insights.staleAccounts.filter((account) => !insights.exceptions.some((item) => item.accountId === account.id))]
                      .slice(0, 6)
                      .map((account) => {
                        const freshness = getFreshness(account.lastSyncAt);
                        return (
                          <button type="button" className="v1-queue-item" key={account.id} onClick={() => setPage("accounts")}>
                            <span>{account.displayName}</span>
                            <small>{account.lastError || `最后同步 ${formatDateTime(account.lastSyncAt)}`}</small>
                            <StatusBadge {...freshness} />
                          </button>
                        );
                      })}
                  </div>
                )}

                <div className="v1-section-header">
                  <div>
                    <h2>任务增量排行</h2>
                    <span>当前同步数据</span>
                  </div>
                  <button type="button" className="v1-text-action" onClick={() => setPage("tasks")}>查看任务</button>
                </div>
                <TaskTable rows={insights.rankedTasks.slice(0, 8)} onSelect={setSelectedTask} compact />
              </>
            ) : null}

            {page === "accounts" ? <AccountsTable accounts={data.accounts} onRefresh={() => void refresh()} /> : null}
            {page === "tasks" ? <TaskPage rows={data.rows} accounts={data.accounts} onSelect={setSelectedTask} /> : null}
            {page === "videos" ? <VideoGrowthTable rows={data.videos} /> : null}
            {page === "analytics" ? <AnalyticsState summary={summary} /> : null}
            </>}
          </section>

          <aside className={`v1-drawer${drawerTask ? " has-selection" : ""}`} aria-label="详情">
            {drawerTask ? (
              <>
                <div className="v1-drawer-heading"><span className="v1-drawer-label">任务详情</span><button type="button" className="v1-drawer-close" onClick={() => setSelectedTask(null)}>关闭</button></div>
                <h2>{drawerTask.taskName}</h2>
                <p>{drawerTask.accountName}</p>
                <dl>
                  <div><dt>当前预估</dt><dd>{formatMoney(getTaskEstimate(drawerTask))}</dd></div>
                  <div><dt>昨日预估</dt><dd>{formatMoney(drawerTask.yesterdayTaskPredictedAmount)}</dd></div>
                  <div><dt>今日增量</dt><dd>{formatSignedMoney(drawerTask.todayPredictedDelta)}</dd></div>
                  <div><dt>实际播放</dt><dd>{formatNumber(drawerTask.actualPlayCount)}</dd></div>
                  <div><dt>最后同步</dt><dd>{formatDateTime(drawerTask.lastSyncedAt)}</dd></div>
                </dl>
              </>
            ) : (
              <>
                <span className="v1-drawer-label">数据状态</span>
                <h2>{summary?.isComplete ? "数据已就绪" : "等待补全"}</h2>
                <dl>
                  <div><dt>新鲜快照</dt><dd>{formatNumber(summary?.freshAccountCount)}</dd></div>
                  <div><dt>沿用快照</dt><dd>{formatNumber(summary?.carriedForwardAccountCount)}</dd></div>
                  <div><dt>缺失账号</dt><dd>{formatNumber(summary?.missingAccountCount)}</dd></div>
                  <div><dt>自动同步</dt><dd>{data.sync?.isRunning ? "进行中" : "空闲"}</dd></div>
                </dl>
              </>
            )}
          </aside>
        </div>
      </main>
    </div>
  );
}

function AccountsTable({ accounts, onRefresh }: { accounts: AccountSummary[]; onRefresh: () => void }) {
  const [displayName, setDisplayName] = useState("");
  const [busyActions, setBusyActions] = useState<Record<string, "create" | "batch" | "login" | "sync" | "archive">>({});
  const [message, setMessage] = useState<string | null>(null);

  async function run(
    action: () => Promise<unknown>,
    id: string,
    actionType: "create" | "batch" | "login" | "sync" | "archive",
    success: string,
    pendingMessage?: string
  ) {
    setBusyActions((current) => ({ ...current, [id]: actionType }));
    setMessage(pendingMessage ?? null);
    try {
      await action();
      setMessage(success);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "操作失败");
    } finally {
      onRefresh();
      setBusyActions((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  async function create() {
    const value = displayName.trim();
    if (!value) {
      setMessage("请输入账号名称");
      return;
    }
    await run(() => createV2Account(value), "create", "create", "账号已创建");
    setDisplayName("");
  }

  return (
    <>
      <div className="v1-section-header v1-account-toolbar">
        <div><h2>活跃账号</h2><span>默认隐藏已归档账号</span></div>
        <div className="v1-account-actions"><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="新增账号名称" /><button type="button" onClick={() => void create()} disabled={Object.keys(busyActions).length > 0}>新增账号</button><button type="button" className="v1-button-secondary" onClick={() => void run(runV2Sync, "all", "batch", "批量同步已提交", "正在提交批量同步...")} disabled={Object.keys(busyActions).length > 0}>批量同步</button></div>
      </div>
      {message ? <div className="v1-inline-message" role="status" aria-live="polite">{message}</div> : null}
      {accounts.length === 0 ? <EmptyState title="暂无活跃账号" /> : (
        <div className="v1-table-wrap"><table className="v1-table"><thead><tr><th>账号名称</th><th>抖音号</th><th>登录状态</th><th>同步状态</th><th>最近同步</th><th>数据新鲜度</th><th>最近错误</th><th>操作</th></tr></thead><tbody>
          {accounts.map((account) => {
            const freshness = getFreshness(account.lastSyncAt);
            const rowAction = busyActions[account.id];
            const rowBusy = rowAction !== undefined;
            const syncing = account.isSyncing || rowAction === "sync";
            return <tr key={account.id}><td>{account.displayName}</td><td>{account.douyinId ?? "--"}</td><td><LoginStatusBadge status={account.loginStatus} /></td><td><StatusBadge label={syncing ? "同步中" : "空闲"} tone={syncing ? "warn" : "neutral"} /></td><td>{formatDateTime(account.lastSyncAt)}</td><td><StatusBadge {...freshness} /></td><td className="v1-cell-error" title={account.lastError ?? undefined}>{account.lastError ?? "--"}</td><td><div className="v1-row-actions"><button type="button" onClick={() => void run(() => launchV2Login(account.id), account.id, "login", "登录窗口已启动")} disabled={rowBusy || account.isSyncing}>登录</button><button type="button" onClick={() => void run(() => syncV2Account(account.id), account.id, "sync", "同步已完成", `正在同步${account.displayName}...`)} disabled={rowBusy || account.isSyncing}>{syncing ? "同步中..." : "同步"}</button><button type="button" className="v1-button-secondary" onClick={() => void run(() => archiveV2Account(account.id), account.id, "archive", "账号已归档")} disabled={rowBusy || account.isSyncing}>归档</button></div></td></tr>;
          })}
        </tbody></table></div>
      )}
    </>
  );
}

type TaskSort = "delta" | "estimate" | "play";

function TaskPage({
  rows,
  accounts,
  onSelect
}: {
  rows: TaskVideoRow[];
  accounts: AccountSummary[];
  onSelect: (row: TaskVideoRow) => void;
}) {
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState<TaskSort>("delta");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<string | null>(null);

  const statuses = useMemo(
    () => [...new Set(rows.map((row) => row.taskStatus))].sort((left, right) => left.localeCompare(right)),
    [rows]
  );
  const groups = useMemo(() => {
    const filtered = rows.filter((row) => (!accountId || row.accountId === accountId) && (!status || row.taskStatus === status));
    const result = groupTaskRows(filtered);

    return result.sort((left, right) => {
      const leftValue = sort === "delta" ? left.todayPredictedDelta : sort === "estimate" ? left.taskEstimate : left.playDelta;
      const rightValue = sort === "delta" ? right.todayPredictedDelta : sort === "estimate" ? right.taskEstimate : right.playDelta;
      return (rightValue ?? -Infinity) - (leftValue ?? -Infinity) || left.task.taskName.localeCompare(right.task.taskName, "zh-CN");
    });
  }, [accountId, rows, sort, status]);

  function toggle(groupId: string) {
    setExpanded((current) => ({ ...current, [groupId]: !current[groupId] }));
  }

  function exportRows() {
    const output = groups.map(({ task, taskEstimate, yesterdayTaskPredictedAmount, todayPredictedDelta, xingtuPlayCount, actualPlayCount, playDelta, settledAmount, videos }) => [
      task.accountName,
      task.taskName,
      task.taskStatus,
      taskEstimate,
      yesterdayTaskPredictedAmount,
      todayPredictedDelta,
      xingtuPlayCount,
      actualPlayCount,
      playDelta,
      settledAmount,
      task.lastSyncedAt,
      videos.length
    ]);
    const worksheet = XLSX.utils.aoa_to_sheet([["账号", "任务名称", "任务状态", "当前预估", "昨日预估", "今日增量", "任务播放量", "实际播放量", "播放差值", "已发放金额", "最后同步时间", "视频数"], ...output]);
    worksheet["!cols"] = [{ wch: 18 }, { wch: 28 }, { wch: 14 }, ...Array.from({ length: 9 }, () => ({ wch: 16 }))];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "任务分析");
    XLSX.writeFile(workbook, "任务分析.xlsx");
    setMessage("当前筛选结果已导出");
  }

  return (
    <>
      <div className="v1-section-header v1-task-toolbar">
        <div><h2>任务分析</h2><span>归档账号默认隐藏，数据仍保留在总览统计中</span></div>
        <div className="v1-filter-actions">
          <select aria-label="账号筛选" value={accountId} onChange={(event) => setAccountId(event.target.value)}>
            <option value="">全部账号</option>
            {accounts.map((account) => <option value={account.id} key={account.id}>{account.displayName}</option>)}
          </select>
          <select aria-label="任务状态筛选" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">全部状态</option>
            {statuses.map((item) => <option value={item} key={item}>{item}</option>)}
          </select>
          <select aria-label="任务排序" value={sort} onChange={(event) => setSort(event.target.value as TaskSort)}>
            <option value="delta">按增量排序</option>
            <option value="estimate">按预估金额排序</option>
            <option value="play">按播放增长排序</option>
          </select>
          <button type="button" className="v1-button-secondary" onClick={exportRows} disabled={groups.length === 0}>导出</button>
        </div>
      </div>
      {message ? <div className="v1-inline-message" role="status" aria-live="polite">{message}</div> : null}
      {groups.length === 0 ? <EmptyState title="暂无符合条件的任务" /> : (
        <div className="v1-task-groups">
          {groups.map(({ groupId, task, videos, taskEstimate, yesterdayTaskPredictedAmount, todayPredictedDelta, xingtuPlayCount, actualPlayCount, playDelta, settledAmount }) => {
            const isExpanded = expanded[groupId] ?? false;
            return <article className="v1-task-card" key={groupId}>
              <div className="v1-task-card-header">
                <button type="button" className="v1-task-card-toggle" aria-expanded={isExpanded} onClick={() => toggle(groupId)}>
                  <span className="v1-task-card-heading"><small>{task.accountName}</small><strong>{task.taskName}</strong></span>
                  <span className="v1-task-card-control">{isExpanded ? "收起视频" : "展开视频"}</span>
                </button>
                <button type="button" className="v1-text-action" onClick={() => onSelect(task)}>详情</button>
              </div>
              <div className="v1-task-card-meta"><StatusBadge label={task.taskStatus} /><span>{videos.length} 个视频</span><span>最后同步 {formatDateTime(task.lastSyncedAt)}</span></div>
              <dl className="v1-task-card-metrics">
                <div><dt>当前预估</dt><dd>{formatMoney(taskEstimate)}</dd></div><div><dt>昨日预估</dt><dd>{formatMoney(yesterdayTaskPredictedAmount)}</dd></div><div><dt>今日增量</dt><dd>{formatSignedMoney(todayPredictedDelta)}</dd></div><div><dt>任务播放</dt><dd>{formatNumber(xingtuPlayCount)}</dd></div><div><dt>实际播放</dt><dd>{formatNumber(actualPlayCount)}</dd></div><div><dt>播放差值</dt><dd>{formatNumber(playDelta)}</dd></div><div><dt>已发放金额</dt><dd>{formatMoney(settledAmount)}</dd></div>
              </dl>
              {isExpanded ? <div className="v1-task-details">
                {videos.length === 0 ? <span>暂无已绑定视频</span> : <table className="v1-table"><thead><tr><th>视频</th><th>状态</th><th>实际播放</th><th>播放差值</th><th>发布时间</th><th>匹配方式</th></tr></thead><tbody>{videos.map((video) => <tr key={`${groupId}:${video.videoId}`}><td>{video.videoTitle ?? video.videoId}</td><td>{video.videoStatus ?? "--"}</td><td>{formatNumber(video.actualPlayCount)}</td><td>{formatNumber(video.playDelta)}</td><td>{formatDateTime(video.publishedAt)}</td><td>{video.matchSource === "manual" ? "手工绑定" : "自动匹配"}</td></tr>)}</tbody></table>}
              </div> : null}
            </article>;
          })}
        </div>
      )}
    </>
  );
}

function TaskTable({ rows, onSelect, compact = false }: { rows: TaskVideoRow[]; onSelect: (row: TaskVideoRow) => void; compact?: boolean }) {
  if (rows.length === 0) {
    return <EmptyState title="暂无任务数据" />;
  }

  return <div className="v1-table-wrap"><table className="v1-table"><thead><tr><th>账号</th><th>任务名称</th><th>状态</th><th>当前预估</th><th>今日增量</th><th>实际播放</th>{compact ? null : <th>最后同步</th>}</tr></thead><tbody>
    {rows.map((row) => <tr key={row.taskId} onClick={() => onSelect(row)} className="v1-selectable-row"><td>{row.accountName}</td><td>{row.taskName}</td><td><StatusBadge label={row.taskStatus} /></td><td>{formatMoney(getTaskEstimate(row))}</td><td>{formatSignedMoney(row.todayPredictedDelta)}</td><td>{formatNumber(row.actualPlayCount)}</td>{compact ? null : <td>{formatDateTime(row.lastSyncedAt)}</td>}</tr>)}
  </tbody></table></div>;
}

function VideoTable({ rows, onSelect }: { rows: TaskVideoRow[]; onSelect: (row: TaskVideoRow) => void }) {
  const [sort, setSort] = useState<VideoSort | null>(null);
  const videos = useMemo(() => sortVideoRows(rows.filter((row) => row.videoId), sort), [rows, sort]);
  if (videos.length === 0) {
    return <EmptyState title="暂无已绑定视频" />;
  }

  function sortHeader(label: string, key: VideoSortKey) {
    const direction = sort?.key === key ? sort.direction : null;
    return <th><button type="button" className={direction ? "v1-sort-button active" : "v1-sort-button"} onClick={() => setSort(nextVideoSort(sort, key))} aria-label={`${label}排序`}><span>{label}</span><span className="v1-sort-indicator" aria-hidden="true">{direction === "asc" ? "▲" : direction === "desc" ? "▼" : "↕"}</span></button></th>;
  }

  return <div className="v1-table-wrap"><table className="v1-table"><thead><tr><th>账号</th><th>视频标题</th><th>关联任务</th>{sortHeader("实际播放", "actualPlayCount")}{sortHeader("播放差值", "playDelta")}{sortHeader("发布时间", "publishedAt")}</tr></thead><tbody>
    {videos.map((row) => <tr key={`${row.taskId}:${row.videoId}`} onClick={() => onSelect(row)} className="v1-selectable-row"><td>{row.accountName}</td><td>{row.videoTitle ?? "--"}</td><td>{row.taskName}</td><td>{formatNumber(row.actualPlayCount)}</td><td>{formatNumber(row.playDelta)}</td><td>{formatDateTime(row.publishedAt)}</td></tr>)}
  </tbody></table></div>;
}

function VideoGrowthTable({ rows }: { rows: VideoPlayGrowthRow[] }) {
  const [sort, setSort] = useState<VideoSort | null>(null);
  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((left, right) => {
      const leftValue = sort.key === "actualPlayCount" ? left.actualPlayCount : sort.key === "playDelta" ? left.playDelta : sort.key === "dailyPlayGrowth" ? left.dailyPlayGrowth : left.publishedAt;
      const rightValue = sort.key === "actualPlayCount" ? right.actualPlayCount : sort.key === "playDelta" ? right.playDelta : sort.key === "dailyPlayGrowth" ? right.dailyPlayGrowth : right.publishedAt;
      if (leftValue === rightValue) return left.videoId.localeCompare(right.videoId);
      if (leftValue === null || leftValue === undefined) return 1;
      if (rightValue === null || rightValue === undefined) return -1;
      const result = typeof leftValue === "number" && typeof rightValue === "number"
        ? leftValue - rightValue
        : String(leftValue).localeCompare(String(rightValue));
      return sort.direction === "asc" ? result : -result;
    });
  }, [rows, sort]);

  function sortHeader(label: string, key: VideoSortKey) {
    const direction = sort?.key === key ? sort.direction : null;
    return <th><button type="button" className={direction ? "v1-sort-button active" : "v1-sort-button"} onClick={() => setSort(nextVideoSort(sort, key))} aria-label={`${label}排序`}><span>{label}</span><span className="v1-sort-indicator" aria-hidden="true">{direction === "asc" ? "▲" : direction === "desc" ? "▼" : "↕"}</span></button></th>;
  }

  if (sortedRows.length === 0) return <EmptyState title="暂无视频数据" />;
  return <div className="v1-table-wrap"><table className="v1-table v1-video-table"><thead><tr><th>账号</th><th>视频标题</th><th>关联任务</th>{sortHeader("实际播放", "actualPlayCount")}{sortHeader("播放差值", "playDelta")}<th>昨日实际播放</th>{sortHeader("今日新增播放量", "dailyPlayGrowth")}{sortHeader("发布时间", "publishedAt")}</tr></thead><tbody>
    {sortedRows.map((row) => <tr key={row.videoId}><td>{row.accountName}</td><td>{row.title}</td><td title={row.taskName ?? undefined}>{row.taskName ?? "--"}</td><td>{formatNumber(row.actualPlayCount)}</td><td className={row.playDelta !== null && row.playDelta < 0 ? "v1-cell-negative" : undefined}>{formatSignedNumber(row.playDelta)}</td><td>{formatNumber(row.yesterdayActualPlayCount)}</td><td className={row.dailyPlayGrowth !== null && row.dailyPlayGrowth < 0 ? "v1-cell-negative" : undefined}>{formatSignedNumber(row.dailyPlayGrowth)}</td><td>{formatDateTime(row.publishedAt)}</td></tr>)}
  </tbody></table></div>;
}

function AnalyticsState({ summary }: { summary: DailyEstimateSummary | null }) {
  const [range, setRange] = useState<"7" | "30" | "custom">("7");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(summary?.snapshotDate ?? "");
  const [trend, setTrend] = useState<DashboardTrend | null>(null);
  const [activeTrendPoint, setActiveTrendPoint] = useState<DashboardTrend["points"][number] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (range !== "custom") {
      setLoading(true);
      setError(null);
      void getDashboardTrend({ days: Number(range) })
        .then(setTrend)
        .catch((caught) => setError(caught instanceof Error ? caught.message : "趋势加载失败"))
        .finally(() => setLoading(false));
      return;
    }

    if (!from || !to || from > to) {
      setTrend(null);
      return;
    }

    setLoading(true);
    setError(null);
    void getDashboardTrend({ from, to })
      .then(setTrend)
      .catch((caught) => setError(caught instanceof Error ? caught.message : "趋势加载失败"))
      .finally(() => setLoading(false));
  }, [from, range, to]);

  const maxTotal = Math.max(...(trend?.points.map((point) => point.total ?? 0).filter(Number.isFinite) ?? [0]), 1);
  const axisTicks = getTrendAxisTicks(maxTotal);
  return (
    <>
      <div className="v1-section-header v1-analytics-toolbar">
        <div><h2>历史趋势</h2><span>{trend ? `${trend.from} 至 ${trend.to}` : "选择统计区间"}</span></div>
        <div className="v1-filter-actions">
          <select aria-label="趋势区间" value={range} onChange={(event) => setRange(event.target.value as "7" | "30" | "custom")}>
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
            <option value="custom">自定义区间</option>
          </select>
          {range === "custom" ? <><input aria-label="趋势开始日期" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /><input aria-label="趋势结束日期" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></> : null}
        </div>
      </div>
      {error ? <div className="v1-alert">{error}</div> : null}
      {loading ? <div className="v1-empty">加载趋势中...</div> : trend?.points.length ? (
        <>
          <div className="v1-trend-chart" role="img" aria-label="预估金额趋势">
            <div className="v1-trend-axis" aria-hidden="true">
              {axisTicks.map((tick) => <span key={tick}>{formatCompactMoney(tick)}</span>)}
            </div>
            <div className="v1-trend-plot-scroll">
              <div className="v1-trend-plot">
                <div className="v1-trend-grid" aria-hidden="true">
                  {axisTicks.map((tick, index) => <span key={tick} style={{ top: `${index / (axisTicks.length - 1) * 100}%` }} />)}
                </div>
                <div className="v1-trend-columns">
                  {trend.points.map((point) => {
                    const height = point.total === null ? 4 : Math.max(4, getTrendBarHeight(point.total, maxTotal));
                    const isActive = activeTrendPoint?.date === point.date;
                    const snapshotStatus = point.isComplete ? "完整" : "待补全";
                    return <div
                      className="v1-trend-column"
                      key={point.date}
                      role="img"
                      tabIndex={0}
                      aria-label={`${point.date}，预估金额 ${formatMoney(point.total)}，快照${snapshotStatus}`}
                      onMouseEnter={() => setActiveTrendPoint(point)}
                      onMouseLeave={() => setActiveTrendPoint(null)}
                      onFocus={() => setActiveTrendPoint(point)}
                      onBlur={() => setActiveTrendPoint(null)}
                    >
                      <div className="v1-trend-bar-stack" style={{ height: `${height}%` }}>
                        <span className="v1-trend-value-label">{formatCompactMoney(point.total)}</span>
                        <div className={`v1-trend-bar${point.isComplete ? "" : " v1-trend-bar-incomplete"}`} />
                      </div>
                      <span className="v1-trend-date">{point.date.slice(5)}</span>
                      {isActive ? <div className="v1-trend-tooltip">
                        <strong>{point.date}</strong>
                        <span>预估金额：{formatMoney(point.total)}</span>
                        <span>快照状态：{snapshotStatus}</span>
                        <span>新鲜快照：{formatNumber(point.freshAccountCount)}</span>
                        <span>沿用快照：{formatNumber(point.carriedForwardAccountCount)}</span>
                        <span>缺失账号：{formatNumber(point.missingAccountCount)}</span>
                      </div> : null}
                    </div>;
                  })}
                </div>
              </div>
            </div>
          </div>
          <div className="v1-table-wrap"><table className="v1-table"><thead><tr><th>日期</th><th>预估金额</th><th>新鲜快照</th><th>沿用快照</th><th>缺失账号</th><th>状态</th></tr></thead><tbody>
            {trend.points.map((point) => <tr key={`${point.date}:row`}><td>{point.date}</td><td>{formatMoney(point.total)}</td><td>{formatNumber(point.freshAccountCount)}</td><td>{formatNumber(point.carriedForwardAccountCount)}</td><td>{formatNumber(point.missingAccountCount)}</td><td><StatusBadge label={point.isComplete ? "完整" : "待补全"} tone={point.isComplete ? "good" : "warn"} /></td></tr>)}
          </tbody></table></div>
        </>
      ) : <div className="v1-analytics-state"><span>当前统计基线</span><strong>{summary?.snapshotDate ?? "--"}</strong><p>暂无可用日快照。</p></div>}
    </>
  );
}
