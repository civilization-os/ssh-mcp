import { useCallback, useEffect, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Search, Pause, Play, RefreshCw, X } from "lucide-react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { translations } from "./i18n";
import type { Language } from "./i18n";
import { GsapAnimatedNumber } from "./GsapAnimatedNumber";

gsap.registerPlugin(useGSAP);

interface MonitorViewProps {
  sessionId: string;
  lang: Language;
}

interface ProcessInfo {
  pid: number;
  cpu: string;
  mem: string;
  command: string;
}

interface StatPoint {
  time: string;
  cpu: number;
  mem: number;
}

const API_BASE = "";

function createInitialStatsHistory(): StatPoint[] {
  const history: StatPoint[] = [];
  const now = new Date();
  for (let index = 19; index >= 0; index--) {
    const sampleTime = new Date(now.getTime() - index * 2000);
    history.push({
      time: `${sampleTime.getHours().toString().padStart(2, "0")}:${sampleTime.getMinutes().toString().padStart(2, "0")}:${sampleTime.getSeconds().toString().padStart(2, "0")}`,
      cpu: 0,
      mem: 0
    });
  }
  return history;
}

export function MonitorView({ sessionId, lang }: MonitorViewProps) {
  const [sysinfo, setSysinfo] = useState("");
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [statsHistory, setStatsHistory] = useState<StatPoint[]>(createInitialStatsHistory);
  const [isPaused, setIsPaused] = useState(false);
  const [procFilter, setProcFilter] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const statsInFlightRef = useRef(false);

  useGSAP(() => {
    gsap.from(".monitor-stat-card", {
      opacity: 0,
      y: 10,
      duration: 0.35,
      stagger: 0.05,
      ease: "power2.out",
      clearProps: "all",
    });
  }, { scope: containerRef });

  const t = (key: keyof typeof translations["en"]): string => {
    return translations[lang][key] || translations["en"][key] || "";
  };

  const latestStats = statsHistory[statsHistory.length - 1] ?? { cpu: 0, mem: 0, time: "--:--:--" };
  const topProcess = processes[0];
  const sysRows = sysinfo
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const idx = line.indexOf(":");
      if (idx === -1) return { label: t("monitorInfo"), value: line };
      return { label: line.slice(0, idx), value: line.slice(idx + 1).trim() };
    });

  const loadMonitorData = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const [sysRes, procRes] = await Promise.all([
        fetch(`${API_BASE}/api/sessions/${sessionId}/sysinfo`, { signal }),
        fetch(`${API_BASE}/api/sessions/${sessionId}/processes?limit=25`, { signal })
      ]);
      const [sysData, procData] = await Promise.all([sysRes.json(), procRes.json()]);
      if (signal?.aborted) return;
      if (sysData.content && sysData.content[0]) {
        setSysinfo(sysData.content[0].text);
      }

      if (procData.content && procData.content[0]) {
        const lines = procData.content[0].text.trim().split("\n");
        const list: ProcessInfo[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].trim().split(/\s+/);
          if (cols.length >= 11) {
            list.push({
              pid: parseInt(cols[1], 10) || 0,
              cpu: cols[2],
              mem: cols[3],
              command: cols.slice(10).join(" ")
            });
          } else if (cols.length >= 4) {
            list.push({
              pid: parseInt(cols[0], 10) || 0,
              cpu: cols[1],
              mem: cols[2],
              command: cols.slice(3).join(" ")
            });
          }
        }
        setProcesses(list);
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      console.error("Failed to load monitor data:", e);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [sessionId]);

  const loadLiveStats = useCallback(async (signal?: AbortSignal) => {
    if (isPaused || statsInFlightRef.current) return;
    statsInFlightRef.current = true;
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/stats`, { signal });
      const data = await res.json();
      if (signal?.aborted) return;
      if (!data.error) {
        const date = new Date(data.time);
        const timeStr = `${date.getHours().toString().padStart(2, "0")}:${date.getMinutes().toString().padStart(2, "0")}:${date.getSeconds().toString().padStart(2, "0")}`;

        setStatsHistory(prev => {
          const next = [...prev, { time: timeStr, cpu: data.cpu, mem: data.mem }];
          if (next.length > 20) return next.slice(next.length - 20);
          return next;
        });
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      console.error("Failed to load live stats", e);
    } finally {
      statsInFlightRef.current = false;
    }
  }, [sessionId, isPaused]);

  useEffect(() => {
    const controller = new AbortController();
    const initialLoad = window.setTimeout(() => {
      void loadMonitorData(controller.signal);
      void loadLiveStats(controller.signal);
    }, 0);
    const timer = setInterval(() => void loadMonitorData(controller.signal), 10000);
    const statsTimer = setInterval(() => void loadLiveStats(controller.signal), 1000);

    return () => {
      controller.abort();
      window.clearTimeout(initialLoad);
      clearInterval(timer);
      clearInterval(statsTimer);
    };
  }, [loadLiveStats, loadMonitorData]);

  const filteredProcesses = processes.filter(p =>
    procFilter.trim() === "" ||
    p.command.toLowerCase().includes(procFilter.toLowerCase()) ||
    String(p.pid).includes(procFilter)
  );

  return (
    <div className="monitor-page" ref={containerRef}>
      <div className="monitor-hero">
        <div>
          <div className="monitor-kicker">{t("monitorKicker")}</div>
          <h2>{t("monitorTitle")}</h2>
          <p>{t("monitorDesc")}</p>
        </div>
        <div className="monitor-stat-strip">
          <div className="monitor-stat-card">
            <span>{t("monitorCpu")}</span>
            <strong>
              <GsapAnimatedNumber value={latestStats.cpu} decimals={1} suffix="%" />
            </strong>
            <i className="monitor-dot monitor-dot-cpu" />
          </div>
          <div className="monitor-stat-card">
            <span>{t("monitorMemory")}</span>
            <strong>
              <GsapAnimatedNumber value={latestStats.mem} decimals={1} suffix="%" />
            </strong>
            <i className="monitor-dot monitor-dot-mem" />
          </div>
          <div className="monitor-stat-card monitor-stat-card-wide">
            <span>{t("monitorTopProcess")}</span>
            <strong title={topProcess?.command}>{topProcess ? topProcess.command : t("monitorWaitingData")}</strong>
          </div>
        </div>
      </div>

      <section className="monitor-chart-card">
        <div className="monitor-card-header">
          <div>
            <h3>{t("monitorRealtimeResources")}</h3>
            <p>{t("monitorLastSample")} {latestStats.time}</p>
          </div>
          <div className="monitor-legend" style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <button
              onClick={() => setIsPaused(!isPaused)}
              className="shadcn-btn shadcn-btn-outline"
              style={{ height: "26px", padding: "0 8px", fontSize: "11px", gap: "4px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
              title={isPaused ? t("monitorResume") : t("monitorPause")}
            >
              {isPaused ? <Play size={11} style={{ color: "#2dd4bf" }} /> : <Pause size={11} />}
              <span>{isPaused ? t("monitorResume") : t("monitorPause")}</span>
            </button>
            <span><i className="monitor-dot monitor-dot-cpu" /> {t("monitorCpu")}</span>
            <span><i className="monitor-dot monitor-dot-mem" /> {t("monitorMemory")}</span>
          </div>
        </div>
        <div className="monitor-chart">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={statsHistory} margin={{ top: 12, right: 24, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="4 8" stroke="hsl(var(--border))" vertical={false} />
              <XAxis dataKey="time" stroke="hsl(var(--muted-foreground))" fontSize={11} tickMargin={10} axisLine={false} tickLine={false} />
              <YAxis domain={[0, 100]} stroke="hsl(var(--muted-foreground))" fontSize={11} axisLine={false} tickLine={false} width={34} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "hsl(var(--popover))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "8px",
                  color: "hsl(var(--popover-foreground))",
                  boxShadow: "0 18px 40px rgba(0, 0, 0, 0.25)"
                }}
              />
              <Line type="monotone" dataKey="cpu" stroke="#38bdf8" strokeWidth={2.5} dot={false} isAnimationActive={false} name={`${t("monitorCpu")} %`} />
              <Line type="monotone" dataKey="mem" stroke="#2dd4bf" strokeWidth={2.5} dot={false} isAnimationActive={false} name={`${t("monitorMemory")} %`} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="monitor-grid">
        <section className="monitor-panel">
          <div className="monitor-card-header">
            <div>
              <h3>{t("sysLoad")}</h3>
              <p>{t("monitorSysSnapshot")}</p>
            </div>
            <button
              onClick={() => void loadMonitorData()}
              className="shadcn-btn shadcn-btn-ghost"
              style={{ width: "26px", height: "26px", padding: 0, color: "hsl(var(--muted-foreground))" }}
              title={t("sftpRefresh")}
              aria-label={t("sftpRefresh")}
            >
              <RefreshCw size={12} className={loading ? "is-spinning" : ""} />
            </button>
          </div>
          <div className="monitor-sysinfo">
            {loading && !sysinfo ? (
              <div className="monitor-empty">{t("monitorLoadingDiagnostics")}</div>
            ) : (
              sysRows.map((row, idx) => (
                <div className="monitor-sysrow" key={`${row.label}-${idx}`}>
                  <span>{row.label}</span>
                  <strong>{row.value}</strong>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="monitor-panel">
          <div className="monitor-card-header" style={{ alignItems: "center" }}>
            <div>
              <h3>{t("processes")}</h3>
              <p>{t("monitorProcessesHint")} ({filteredProcesses.length})</p>
            </div>
            <div style={{ position: "relative", width: "210px" }}>
              <Search size={12} style={{ position: "absolute", left: "8px", top: "50%", transform: "translateY(-50%)", color: "hsl(var(--muted-foreground))" }} />
              <input
                type="text"
                value={procFilter}
                onChange={e => setProcFilter(e.target.value)}
                placeholder={t("monitorFilterPlaceholder")}
                className="shadcn-input"
                style={{ width: "100%", height: "28px", paddingLeft: "26px", paddingRight: procFilter ? "24px" : "8px", fontSize: "11px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
              />
              {procFilter && (
                <button
                  onClick={() => setProcFilter("")}
                  style={{ position: "absolute", right: "6px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "hsl(var(--muted-foreground))" }}
                  aria-label={lang === "zh" ? "清除筛选" : "Clear filter"}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </div>
          <div className="monitor-table-wrap">
            <table className="monitor-table">
              <thead>
                <tr>
                  <th>PID</th>
                  <th>CPU</th>
                  <th>MEM</th>
                  <th>{t("monitorCommand")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredProcesses.map((proc, idx) => (
                  <tr key={proc.pid ? `${proc.pid}-${idx}` : idx}>
                    <td className="tabular-nums">{proc.pid}</td>
                    <td>
                      <span className="monitor-cpu tabular-nums">
                        {(parseFloat(proc.cpu) || 0).toFixed(1)}%
                      </span>
                    </td>
                    <td>
                      <span className="monitor-mem tabular-nums">
                        {(parseFloat(proc.mem) || 0).toFixed(1)}%
                      </span>
                    </td>
                    <td title={proc.command}>{proc.command}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
