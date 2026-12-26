import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { translations } from "./i18n";

gsap.registerPlugin(useGSAP);
import type { Language } from "./i18n";
import {
  Folder,
  File,
  FileCode,
  FileImage,
  FileArchive,
  FileText,
  Link as LinkIcon,
  ArrowLeft,
  Search,
  UploadCloud,
  FolderPlus,
  RefreshCw,
  Copy,
  Check,
  Pencil,
  Trash2,
  Download,
  ExternalLink,
  X,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  XCircle,
  CheckSquare,
  Square
} from "lucide-react";

const API_BASE = "";
const COMMON_REMOTE_DIRS = ["/", "/root", "/home", "/etc", "/var/log", "/opt", "/tmp", "/usr/local"];

function loadRecentPaths(sessionId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`ssh-mcp-sftp-recent:${sessionId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function saveRecentPath(sessionId: string, dirPath: string): string[] {
  const prev = loadRecentPaths(sessionId).filter(p => p !== dirPath);
  const next = [dirPath, ...prev].slice(0, 12);
  try {
    window.localStorage.setItem(`ssh-mcp-sftp-recent:${sessionId}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function removeRecentPath(sessionId: string, dirPath: string): string[] {
  const next = loadRecentPaths(sessionId).filter(p => p !== dirPath);
  try {
    window.localStorage.setItem(`ssh-mcp-sftp-recent:${sessionId}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function clearRecentPaths(sessionId: string): string[] {
  try {
    window.localStorage.removeItem(`ssh-mcp-sftp-recent:${sessionId}`);
  } catch {
    // ignore storage errors
  }
  return [];
}

function loadPinnedPaths(sessionId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`ssh-mcp-sftp-pinned:${sessionId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function togglePinnedPath(sessionId: string, dirPath: string): string[] {
  const prev = loadPinnedPaths(sessionId);
  const next = prev.includes(dirPath)
    ? prev.filter(p => p !== dirPath)
    : [dirPath, ...prev].slice(0, 12);
  try {
    window.localStorage.setItem(`ssh-mcp-sftp-pinned:${sessionId}`, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface SftpFile {
  name: string;
  type: "file" | "dir" | "symlink";
  size: number;
  mode: string;
  mtime: number;
  linkTarget?: string;
}

interface SftpViewProps {
  sessionId: string;
  lang: Language;
}

interface TransferItem {
  id: string;
  direction: "upload" | "download";
  name: string;
  size: number;
  loaded: number;
  percent: number;
  speed: string;
  status: "uploading" | "downloading" | "done" | "error" | "aborted";
  error?: string;
  xhr?: XMLHttpRequest;
  abortController?: AbortController;
}

export function SftpView({ sessionId, lang, onOpenFile }: SftpViewProps & { onOpenFile?: (path: string) => void }) {
  const [path, setPath] = useState("/");
  const [files, setFiles] = useState<SftpFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<SftpFile | null>(null);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<{ msg: string; type: "success" | "error" | "" }>({
    msg: "",
    type: ""
  });
  const [renameTarget, setRenameTarget] = useState<SftpFile | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [mkdirMode, setMkdirMode] = useState(false);
  const [mkdirName, setMkdirName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [isEditingPath, setIsEditingPath] = useState(false);
  const [pathInputValue, setPathInputValue] = useState("");
  const [copiedPath, setCopiedPath] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [sudoUser, setSudoUser] = useState<string>("");
  const [showDirDropdown, setShowDirDropdown] = useState(false);
  const [recentPaths, setRecentPaths] = useState<string[]>(() => loadRecentPaths(sessionId));
  const [pinnedPaths, setPinnedPaths] = useState<string[]>(() => loadPinnedPaths(sessionId));
  const dirDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setRecentPaths(loadRecentPaths(sessionId));
      setPinnedPaths(loadPinnedPaths(sessionId));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionId]);

  useEffect(() => {
    if (!showDirDropdown) return;
    const onMouseDown = (e: MouseEvent) => {
      if (dirDropdownRef.current && !dirDropdownRef.current.contains(e.target as Node)) {
        setShowDirDropdown(false);
      }
    };
    window.addEventListener("mousedown", onMouseDown);
    return () => window.removeEventListener("mousedown", onMouseDown);
  }, [showDirDropdown]);

  // Transfer queue & state
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [isTransfersExpanded, setIsTransfersExpanded] = useState(true);
  const [conflictFiles, setConflictFiles] = useState<{ existing: string[]; pending: globalThis.File[] } | null>(null);
  const [batchDeleteConfirmCount, setBatchDeleteConfirmCount] = useState<number | null>(null);

  const uploadRef = useRef<HTMLInputElement>(null);
  const tableCardRef = useRef<HTMLDivElement>(null);
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useGSAP(() => {
    if (!loading && files.length > 0) {
      gsap.from(".sftp-row", {
        opacity: 0,
        y: 6,
        duration: 0.22,
        stagger: {
          each: 0.015,
          from: "start",
          ease: "power1.out",
        },
        ease: "power2.out",
        clearProps: "all",
      });
    }
  }, { scope: tableCardRef, dependencies: [path, loading] });

  const t = (key: keyof typeof translations["en"]): string =>
    translations[lang][key] || translations["en"][key] || "";

  const folderCount = files.filter(file => file.type === "dir").length;
  const fileCount = files.length - folderCount;
  const selectedFilePath = selectedFile ? `${path.endsWith("/") ? path : `${path}/`}${selectedFile.name}` : "";

  const showStatus = useCallback((msg: string, type: "success" | "error") => {
    setStatus({ msg, type });
    if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    statusTimerRef.current = setTimeout(() => setStatus({ msg: "", type: "" }), 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current) clearTimeout(statusTimerRef.current);
    };
  }, []);

  const loadFiles = useCallback(async (targetPath: string, overrideSudoUser?: string) => {
    setLoading(true);
    setSelectedFile(null);
    setSelectedNames(new Set());
    const activeSudo = overrideSudoUser !== undefined ? overrideSudoUser : sudoUser;
    const sudoParam = activeSudo ? `&sudoUser=${encodeURIComponent(activeSudo)}` : "";
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/sftp/list?path=${encodeURIComponent(targetPath)}${sudoParam}`);
      const data = await res.json();
      if (!data.isError && data.content && data.content[0]) {
        const parsedFiles = JSON.parse(data.content[0].text);
        parsedFiles.sort((a: SftpFile, b: SftpFile) => {
          const rank = (type: string) => type === "dir" ? 0 : type === "symlink" ? 1 : 2;
          if (rank(a.type) !== rank(b.type)) return rank(a.type) - rank(b.type);
          return a.name.localeCompare(b.name);
        });
        setFiles(parsedFiles);
        setPath(targetPath);
        setRecentPaths(saveRecentPath(sessionId, targetPath));
      } else {
        showStatus(data.error || data.content?.[0]?.text || "Failed to load directory", "error");
      }
    } catch {
      showStatus("Network error", "error");
    } finally {
      setLoading(false);
    }
  }, [sessionId, showStatus, sudoUser]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadFiles("/"), 0);
    return () => window.clearTimeout(initialLoad);
  }, [loadFiles]);

  const handleRowDoubleClick = (file: SftpFile) => {
    if (file.type === "dir") {
      const slash = path.endsWith("/") ? "" : "/";
      loadFiles(`${path}${slash}${file.name}`);
    } else if (file.type === "file" || file.type === "symlink") {
      if (onOpenFile) onOpenFile(path === "/" ? `/${file.name}` : `${path}/${file.name}`);
    }
  };

  const handleRowClick = (file: SftpFile) => {
    setSelectedFile(prev => prev?.name === file.name ? null : file);
  };

  const handleToggleSelect = (fileName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedNames(prev => {
      const next = new Set(prev);
      if (next.has(fileName)) {
        next.delete(fileName);
      } else {
        next.add(fileName);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedNames.size === filteredFiles.length) {
      setSelectedNames(new Set());
    } else {
      setSelectedNames(new Set(filteredFiles.map(f => f.name)));
    }
  };

  const handleBack = () => {
    if (path === "/") return;
    const parentPath = path.substring(0, path.lastIndexOf("/")) || "/";
    loadFiles(parentPath);
  };

  const getFilePath = (name: string) => {
    const slash = path.endsWith("/") ? "" : "/";
    return `${path}${slash}${name}`;
  };

  // Delete file / directory
  const handleDelete = async (file: SftpFile) => {
    if (!confirm(`${t("confirmDeleteTitle")}\n${file.name}`)) return;
    try {
      const res = await fetch(
        `${API_BASE}/api/sessions/${sessionId}/sftp/delete?path=${encodeURIComponent(getFilePath(file.name))}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (data.isError) throw new Error(data.content?.[0]?.text);
      showStatus(`✓ ${t("sftpDeletedOk")}: ${file.name}`, "success");
      loadFiles(path);
    } catch (error: unknown) {
      showStatus(`✗ ${errorMessage(error)}`, "error");
    }
  };

  // Batch delete
  const handleBatchDelete = () => {
    const count = selectedNames.size;
    if (count === 0) return;
    setBatchDeleteConfirmCount(count);
  };

  const executeBatchDelete = async () => {
    const count = selectedNames.size;
    setBatchDeleteConfirmCount(null);
    if (count === 0) return;

    setLoading(true);
    let deletedCount = 0;
    for (const name of selectedNames) {
      try {
        const res = await fetch(
          `${API_BASE}/api/sessions/${sessionId}/sftp/delete?path=${encodeURIComponent(getFilePath(name))}`,
          { method: "DELETE" }
        );
        const data = await res.json();
        if (!data.isError) deletedCount++;
      } catch (err) {
        console.error("Failed to delete item:", name, err);
      }
    }
    showStatus(`✓ ${t("sftpDeletedOk")} (${deletedCount}/${count})`, "success");
    loadFiles(path);
  };

  // Batch download
  const handleBatchDownload = () => {
    const downloadables = files.filter(f => selectedNames.has(f.name) && f.type === "file");
    if (downloadables.length === 0) return;
    showStatus(`✓ ${t("sftpDownloadStarted")}: ${downloadables.length} 项`, "success");
    downloadables.forEach((file, idx) => {
      setTimeout(() => {
        handleDownload(file);
      }, idx * 250);
    });
  };

  // Rename
  const handleRenameSubmit = async () => {
    if (!renameTarget || !renameValue.trim()) return;
    try {
      const oldPath = getFilePath(renameTarget.name);
      const newPath = getFilePath(renameValue.trim());
      const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/sftp/rename`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldPath, newPath })
      });
      const data = await res.json();
      if (data.isError) throw new Error(data.content?.[0]?.text);
      showStatus(`✓ ${t("sftpRenamedOk")}`, "success");
      setRenameTarget(null);
      loadFiles(path);
    } catch (error: unknown) {
      showStatus(`✗ ${errorMessage(error)}`, "error");
    }
  };

  // Mkdir
  const handleMkdir = async () => {
    if (!mkdirName.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/sftp/mkdir`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: getFilePath(mkdirName.trim()) })
      });
      const data = await res.json();
      if (data.isError) throw new Error(data.content?.[0]?.text);
      showStatus(`✓ ${t("sftpMkdirOk")}: ${mkdirName}`, "success");
      setMkdirMode(false);
      setMkdirName("");
      loadFiles(path);
    } catch (error: unknown) {
      showStatus(`✗ ${errorMessage(error)}`, "error");
    }
  };

  // Progress-tracked streaming download (shown in Transfer Queue with speed & cancel)
  const handleDownload = async (file: SftpFile) => {
    if (file.type !== "file") return;
    const id = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const sudoParam = sudoUser ? `&sudoUser=${encodeURIComponent(sudoUser)}` : "";
    const downloadUrl = `${API_BASE}/api/sessions/${sessionId}/sftp/download?path=${encodeURIComponent(getFilePath(file.name))}${sudoParam}`;
    const abortController = new AbortController();

    const newTransfer: TransferItem = {
      id,
      direction: "download",
      name: file.name,
      size: file.size,
      loaded: 0,
      percent: 0,
      speed: "",
      status: "downloading",
      abortController,
    };

    setTransfers(prev => [newTransfer, ...prev]);
    setIsTransfersExpanded(true);
    showStatus(`✓ ${t("sftpDownloadStarted")}: ${file.name}`, "success");

    try {
      const res = await fetch(downloadUrl, { signal: abortController.signal });
      if (!res.ok) {
        let errMsg = `Download failed (${res.status})`;
        try {
          const parsed = await res.json();
          errMsg = parsed.error || errMsg;
        } catch {
          // ignore non-json error body
        }
        throw new Error(errMsg);
      }

      const contentLengthHeader = res.headers.get("Content-Length");
      const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : file.size;
      const effectiveTotal = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : file.size;

      const reader = res.body?.getReader();
      const chunks: BlobPart[] = [];
      let loaded = 0;
      let lastTime = Date.now();
      let lastLoaded = 0;

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            const now = Date.now();
            const elapsed = (now - lastTime) / 1000;
            if (elapsed >= 0.2 || (effectiveTotal > 0 && loaded >= effectiveTotal)) {
              const bytesPerSec = elapsed > 0 ? (loaded - lastLoaded) / elapsed : 0;
              const speedStr = bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : "";
              const percent = effectiveTotal > 0
                ? Math.min(99, Math.round((loaded / effectiveTotal) * 100))
                : 0;
              lastTime = now;
              lastLoaded = loaded;
              setTransfers(prev => prev.map(item => item.id === id ? {
                ...item,
                size: effectiveTotal || loaded,
                loaded,
                percent,
                speed: speedStr || item.speed,
              } : item));
            }
          }
        }
      } else {
        const blob = await res.blob();
        chunks.push(blob);
        loaded = blob.size;
      }

      const blob = new Blob(chunks, { type: "application/octet-stream" });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);

      setTransfers(prev => prev.map(item => item.id === id ? {
        ...item,
        size: effectiveTotal || loaded,
        loaded: effectiveTotal || loaded,
        percent: 100,
        status: "done",
        speed: "",
      } : item));
      showStatus(`✓ ${t("sftpDownloadOk")}: ${file.name}`, "success");
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      setTransfers(prev => prev.map(item => item.id === id ? {
        ...item,
        status: isAbort ? "aborted" : "error",
        error: isAbort ? t("sftpTransferAborted") : errorMessage(err),
        speed: "",
      } : item));
      if (!isAbort) {
        showStatus(`✗ ${errorMessage(err)}`, "error");
      }
    }
  };

  // Progress-tracked Upload via XHR
  const uploadWithProgress = (file: globalThis.File): Promise<void> => {
    return new Promise((resolve, reject) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const remotePath = getFilePath(file.name);
      const formData = new FormData();
      formData.append("file", file);

      const xhr = new XMLHttpRequest();

      const newTransfer: TransferItem = {
        id,
        direction: "upload",
        name: file.name,
        size: file.size,
        loaded: 0,
        percent: 0,
        speed: "",
        status: "uploading",
        xhr
      };

      setTransfers(prev => [newTransfer, ...prev]);

      let lastTime = Date.now();
      let lastLoaded = 0;

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const now = Date.now();
          const elapsed = (now - lastTime) / 1000;
          let speedStr = "";
          if (elapsed >= 0.25) {
            const bytesPerSec = (e.loaded - lastLoaded) / elapsed;
            speedStr = `${formatBytes(bytesPerSec)}/s`;
            lastTime = now;
            lastLoaded = e.loaded;
          }
          const percent = Math.min(99, Math.round((e.loaded / e.total) * 100));
          setTransfers(prev => prev.map(item => item.id === id ? {
            ...item,
            loaded: e.loaded,
            percent,
            speed: speedStr || item.speed
          } : item));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          setTransfers(prev => prev.map(item => item.id === id ? {
            ...item,
            loaded: file.size,
            percent: 100,
            status: "done",
            speed: ""
          } : item));
          resolve();
        } else {
          let errText = "Upload failed";
          try {
            const parsed = JSON.parse(xhr.responseText);
            errText = parsed.error || parsed.content?.[0]?.text || errText;
          } catch (err) {
            console.debug("Non-JSON upload error response:", err);
          }
          setTransfers(prev => prev.map(item => item.id === id ? {
            ...item,
            status: "error",
            error: errText,
            speed: ""
          } : item));
          reject(new Error(errText));
        }
      };

      xhr.onerror = () => {
        setTransfers(prev => prev.map(item => item.id === id ? {
          ...item,
          status: "error",
          error: "Network error",
          speed: ""
        } : item));
        reject(new Error("Network error"));
      };

      xhr.onabort = () => {
        setTransfers(prev => prev.map(item => item.id === id ? {
          ...item,
          status: "aborted",
          error: t("sftpTransferAborted"),
          speed: ""
        } : item));
        reject(new Error("Upload aborted"));
      };

      xhr.open("POST", `${API_BASE}/api/sessions/${sessionId}/sftp/upload?path=${encodeURIComponent(remotePath)}`);
      xhr.send(formData);
    });
  };

  const executeBatchUpload = async (filesToUpload: globalThis.File[]) => {
    if (filesToUpload.length === 0) return;
    setIsTransfersExpanded(true);
    let successCount = 0;
    for (const file of filesToUpload) {
      try {
        await uploadWithProgress(file);
        successCount++;
      } catch (err) {
        console.error("File upload failed:", file.name, err);
      }
    }
    if (successCount > 0) {
      showStatus(`✓ ${t("sftpUploadOk")} (${successCount}/${filesToUpload.length})`, "success");
      loadFiles(path);
    }
  };

  const handleIncomingFiles = (incoming: globalThis.File[]) => {
    if (incoming.length === 0) return;
    const existingNames = new Set(files.map(f => f.name));
    const conflicts = incoming.filter(f => existingNames.has(f.name)).map(f => f.name);

    if (conflicts.length > 0) {
      setConflictFiles({ existing: conflicts, pending: incoming });
    } else {
      executeBatchUpload(incoming);
    }
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    if (uploadRef.current) uploadRef.current.value = "";
    if (selected.length > 0) {
      handleIncomingFiles(selected);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    const droppedFiles = Array.from(e.dataTransfer.files);
    if (droppedFiles.length > 0) {
      handleIncomingFiles(droppedFiles);
    }
  };

  const handleCancelTransfer = (transferId: string) => {
    const item = transfers.find(t => t.id === transferId);
    if (!item) return;
    if (item.xhr && item.status === "uploading") {
      item.xhr.abort();
    } else if (item.abortController && item.status === "downloading") {
      item.abortController.abort();
    }
  };

  const handleClearCompletedTransfers = () => {
    setTransfers(prev => prev.filter(t => t.status === "uploading" || t.status === "downloading"));
  };

  const handleStartEditPath = () => {
    setPathInputValue(path);
    setIsEditingPath(true);
  };

  const handleJumpPath = () => {
    setIsEditingPath(false);
    const target = pathInputValue.trim();
    if (target && target !== path) {
      loadFiles(target.startsWith("/") ? target : `/${target}`);
    }
  };

  const handleCopyPath = () => {
    const textToCopy = selectedFilePath || path;
    navigator.clipboard.writeText(textToCopy);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 2000);
  };

  const filteredFiles = files.filter(f =>
    searchQuery.trim() === "" || f.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const activeTransfers = transfers.filter(t => t.status === "uploading" || t.status === "downloading");
  const activeTransfersCount = activeTransfers.length;
  const completedTransfersCount = transfers.filter(t => t.status === "done").length;
  const totalActivePercent = activeTransfersCount > 0
    ? Math.round(
        activeTransfers.reduce((acc, cur) => acc + cur.percent, 0) /
        activeTransfersCount
      )
    : 0;

  return (
    <div className="sftp-page" style={{ position: "relative", height: "100%", display: "flex", flexDirection: "column" }}>
      {/* Top Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "hsl(var(--foreground))", display: "flex", alignItems: "center", gap: "8px" }}>
            <Folder size={18} className="text-amber-500" style={{ color: "#f59e0b" }} />
            {t("sftpTitle")}
          </h2>
          <div className="sftp-summary">
            {files.length} {t("sftpItemsSummary")} · {folderCount} {t("sftpFolderCount")} · {fileCount} {t("sftpFileCount")}
            {selectedFile && <> · {t("sftpSelected")}: <code style={{ color: "hsl(var(--primary))", fontWeight: 600 }}>{selectedFile.name}</code></>}
          </div>
          <button
            type="button"
            onClick={() => {
              const next = sudoUser ? "" : "root";
              setSudoUser(next);
              void loadFiles(path, next);
            }}
            className="shadcn-btn shadcn-btn-outline"
            style={{
              height: "26px",
              padding: "0 10px",
              fontSize: "11px",
              fontWeight: 600,
              gap: "5px",
              borderRadius: "999px",
              background: sudoUser ? "rgba(245, 158, 11, 0.16)" : undefined,
              borderColor: sudoUser ? "rgba(245, 158, 11, 0.55)" : undefined,
              color: sudoUser ? "#f59e0b" : undefined,
            }}
            title={lang === "zh" ? "切换 sudo (root) 提权浏览与下载受限目录（需远端免密 sudo）" : "Toggle sudo (root) privilege for restricted directories (requires passwordless sudo)"}
          >
            <span>{sudoUser ? (lang === "zh" ? "sudo: root 已开启" : "sudo: root ON") : (lang === "zh" ? "sudo 提权" : "sudo mode")}</span>
          </button>
        </div>

        {/* Status Toast */}
        {status.msg && (
          <div style={{
            fontSize: "12px",
            fontWeight: 500,
            padding: "6px 14px",
            borderRadius: "6px",
            background: status.type === "success" ? "hsl(var(--accent))" : "rgba(239, 68, 68, 0.12)",
            border: `1px solid ${status.type === "success" ? "hsl(var(--primary) / 0.45)" : "rgba(239, 68, 68, 0.35)"}`,
            color: status.type === "success" ? "hsl(var(--accent-foreground))" : "#f87171",
            boxShadow: "0 4px 12px rgba(15, 23, 42, 0.14)",
            animation: "fadeIn 0.2s ease",
          }}>
            {status.msg}
          </div>
        )}
      </div>

      {/* Toolbar & Path Breadcrumb */}
      <div className="sftp-toolbar shadcn-card" style={{ padding: "8px 12px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", borderRadius: "8px", marginTop: "10px" }}>
        {/* Back Button */}
        <button
          onClick={handleBack}
          disabled={path === "/"}
          className="shadcn-btn shadcn-btn-outline"
          style={{ padding: "6px 10px", height: "32px", fontSize: "12px", display: "flex", alignItems: "center", gap: "5px" }}
          title={t("backBtn")}
        >
          <ArrowLeft size={14} />
          <span>{t("backBtn")}</span>
        </button>

        {/* Path Bar: Interactive Breadcrumbs or Text Input */}
        <div ref={dirDropdownRef} style={{ flex: 1, minWidth: "220px", display: "flex", alignItems: "center", gap: "6px", position: "relative" }}>
          {isEditingPath ? (
            <div style={{ flex: 1, display: "flex", alignItems: "center", gap: "6px" }}>
              <input
                autoFocus
                type="text"
                value={pathInputValue}
                onChange={e => setPathInputValue(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter") handleJumpPath();
                  if (e.key === "Escape") setIsEditingPath(false);
                }}
                onBlur={handleJumpPath}
                placeholder={t("sftpJumpPath")}
                className="shadcn-input"
                style={{ flex: 1, height: "32px", padding: "4px 10px", fontFamily: "monospace", fontSize: "12px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
              />
            </div>
          ) : (
            <div
              style={{
                flex: 1,
                fontFamily: "monospace",
                fontSize: "12px",
                padding: "4px 10px",
                display: "flex",
                alignItems: "center",
                gap: "2px",
                overflowX: "auto",
                whiteSpace: "nowrap",
                cursor: "pointer",
                borderRadius: "6px",
                background: "hsl(var(--secondary))",
                border: "1px solid hsl(var(--border))"
              }}
              title={lang === "zh" ? "点击编辑或跳转路径" : "Click to edit path directly"}
              onClick={handleStartEditPath}
            >
              <span style={{ color: "hsl(var(--primary))", fontWeight: 700 }}>/</span>
              {path.replace(/^\//, "").split("/").filter(Boolean).map((seg, i, arr) => (
                <span key={i} style={{ display: "inline-flex", alignItems: "center" }}>
                  <span
                    style={{
                      color: i === arr.length - 1 ? "hsl(var(--foreground))" : "hsl(var(--muted-foreground))",
                      fontWeight: i === arr.length - 1 ? 600 : 400,
                      padding: "1px 4px",
                      borderRadius: "4px",
                      cursor: "pointer"
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      const newPath = "/" + arr.slice(0, i + 1).join("/");
                      loadFiles(newPath);
                    }}
                  >
                    {seg}
                  </span>
                  {i < arr.length - 1 && <span style={{ color: "#475569", margin: "0 2px" }}>/</span>}
                </span>
              ))}
            </div>
          )}

          {/* Quick Directory Dropdown */}
          <button
            type="button"
            onClick={() => setShowDirDropdown(prev => !prev)}
            className="shadcn-btn shadcn-btn-outline"
            style={{ width: "32px", height: "32px", padding: 0, flexShrink: 0 }}
            title={lang === "zh" ? "快捷目录与最近访问" : "Quick & recent directories"}
            aria-label={lang === "zh" ? "快捷目录" : "Quick directories"}
          >
            <ChevronDown size={14} style={{ transform: showDirDropdown ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }} />
          </button>

          {showDirDropdown && (
            <div
              style={{
                position: "absolute",
                top: "calc(100% + 6px)",
                left: 0,
                right: 0,
                zIndex: 60,
                background: "hsl(var(--popover))",
                border: "1px solid hsl(var(--border))",
                borderRadius: "8px",
                boxShadow: "0 16px 36px rgba(0, 0, 0, 0.35)",
                padding: "6px",
                maxHeight: "300px",
                overflowY: "auto",
              }}
            >
              {/* Session Pinned Directories */}
              <div style={{ marginBottom: "6px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 8px" }}>
                  <span style={{ fontSize: "10px", fontWeight: 600, color: "hsl(var(--muted-foreground))", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                    {lang === "zh" ? "当前会话收藏" : "Session Bookmarks"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPinnedPaths(togglePinnedPath(sessionId, path))}
                    style={{
                      background: "transparent",
                      border: "none",
                      color: "hsl(var(--primary))",
                      fontSize: "11px",
                      fontWeight: 600,
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    {pinnedPaths.includes(path)
                      ? (lang === "zh" ? "取消收藏当前" : "Unpin current")
                      : (lang === "zh" ? "+ 收藏当前目录" : "+ Pin current")}
                  </button>
                </div>
                {pinnedPaths.length > 0 && pinnedPaths.map(dir => (
                  <div
                    key={`pinned:${dir}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "6px",
                      borderRadius: "6px",
                      background: path === dir ? "hsl(var(--accent))" : "transparent",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowDirDropdown(false);
                        void loadFiles(dir);
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: "7px",
                        padding: "6px 8px",
                        border: "none",
                        background: "transparent",
                        color: "hsl(var(--foreground))",
                        fontSize: "12px",
                        fontFamily: "monospace",
                        cursor: "pointer",
                        textAlign: "left",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Folder size={13} style={{ color: "#2dd4bf", flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{dir}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPinnedPaths(togglePinnedPath(sessionId, dir))}
                      style={{ background: "none", border: "none", color: "hsl(var(--muted-foreground))", cursor: "pointer", padding: "4px 6px" }}
                      title={lang === "zh" ? "取消收藏" : "Remove bookmark"}
                    >
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>

              {recentPaths.length > 0 && (
                <div style={{ marginBottom: "6px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 8px" }}>
                    <span style={{ fontSize: "10px", fontWeight: 600, color: "hsl(var(--muted-foreground))", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                      {lang === "zh" ? "当前会话历史" : "Session History"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRecentPaths(clearRecentPaths(sessionId))}
                      style={{ background: "transparent", border: "none", color: "hsl(var(--muted-foreground))", fontSize: "11px", cursor: "pointer", padding: 0 }}
                    >
                      {lang === "zh" ? "清空" : "Clear"}
                    </button>
                  </div>
                  {recentPaths.map(dir => (
                    <div
                      key={`recent:${dir}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        borderRadius: "6px",
                        background: path === dir ? "hsl(var(--accent))" : "transparent",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowDirDropdown(false);
                          void loadFiles(dir);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          alignItems: "center",
                          gap: "7px",
                          padding: "6px 8px",
                          border: "none",
                          background: "transparent",
                          color: "hsl(var(--foreground))",
                          fontSize: "12px",
                          fontFamily: "monospace",
                          cursor: "pointer",
                          textAlign: "left",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <Folder size={13} style={{ color: "#f59e0b", flexShrink: 0 }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{dir}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecentPaths(removeRecentPath(sessionId, dir))}
                        style={{ background: "none", border: "none", color: "hsl(var(--muted-foreground))", cursor: "pointer", padding: "4px 6px" }}
                        title={lang === "zh" ? "移除记录" : "Remove history entry"}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <div style={{ fontSize: "10px", fontWeight: 600, color: "hsl(var(--muted-foreground))", padding: "4px 8px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                  {lang === "zh" ? "常用目录" : "Common Directories"}
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "4px" }}>
                  {COMMON_REMOTE_DIRS.map(dir => (
                    <button
                      key={`common:${dir}`}
                      type="button"
                      onClick={() => {
                        setShowDirDropdown(false);
                        void loadFiles(dir);
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "6px",
                        padding: "5px 8px",
                        border: "1px solid hsl(var(--border) / 0.6)",
                        borderRadius: "6px",
                        background: path === dir ? "hsl(var(--accent))" : "transparent",
                        color: "hsl(var(--foreground))",
                        fontSize: "12px",
                        fontFamily: "monospace",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <Folder size={12} style={{ color: "#f59e0b", flexShrink: 0 }} />
                        <span>{dir}</span>
                      </span>
                      {path === dir && <Check size={11} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Copy path button */}
          <button
            onClick={handleCopyPath}
            className="shadcn-btn shadcn-btn-outline"
            style={{ width: "32px", height: "32px", padding: 0, flexShrink: 0 }}
            title={copiedPath ? t("sftpCopied") : t("sftpCopyPath")}
          >
            {copiedPath ? <Check size={13} style={{ color: "hsl(var(--primary))" }} /> : <Copy size={13} />}
          </button>
        </div>

        {/* Search / Filter box */}
        <div style={{ position: "relative", width: "180px" }}>
          <Search size={13} style={{ position: "absolute", left: "9px", top: "50%", transform: "translateY(-50%)", color: "hsl(var(--muted-foreground))" }} />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t("sftpSearchPlaceholder")}
            className="shadcn-input"
            style={{ width: "100%", height: "32px", paddingLeft: "28px", paddingRight: searchQuery ? "26px" : "10px", fontSize: "11px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              style={{ position: "absolute", right: "6px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "hsl(var(--muted-foreground))", padding: "2px" }}
              aria-label={lang === "zh" ? "清除筛选" : "Clear filter"}
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Toolbar Buttons */}
        <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
          <button
            onClick={() => { setMkdirMode(true); setMkdirName(""); }}
            className="shadcn-btn shadcn-btn-outline"
            style={{ padding: "6px 11px", height: "32px", fontSize: "12px", display: "flex", alignItems: "center", gap: "5px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
          >
            <FolderPlus size={14} />
            <span>{t("sftpMkdir")}</span>
          </button>

          {/* Multiple File Upload */}
          <button
            onClick={() => uploadRef.current?.click()}
            className="shadcn-btn shadcn-btn-primary"
            style={{ padding: "6px 12px", height: "32px", fontSize: "12px", display: "flex", alignItems: "center", gap: "5px", background: "hsl(var(--primary))", color: "hsl(var(--primary-foreground))", border: "1px solid hsl(var(--primary))" }}
          >
            <UploadCloud size={14} />
            <span>{t("sftpUpload")}</span>
          </button>
          <input ref={uploadRef} type="file" multiple style={{ display: "none" }} onChange={handleUpload} />

          <button
            onClick={() => loadFiles(path)}
            className="shadcn-btn shadcn-btn-outline"
            style={{ padding: "6px 10px", height: "32px", fontSize: "12px", display: "flex", alignItems: "center", gap: "5px", background: "hsl(var(--secondary))", color: "hsl(var(--foreground))", border: "1px solid hsl(var(--border))" }}
            title={t("sftpRefresh")}
          >
            <RefreshCw size={13} className={loading ? "is-spinning" : ""} />
          </button>
        </div>
      </div>

      {/* Batch Actions Bar (Visible when items selected) */}
      <AnimatePresence>
        {selectedNames.size > 0 && (
          <motion.div
            className="shadcn-card"
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "6px 14px",
              borderRadius: "6px",
              marginTop: "6px",
              background: "hsl(var(--accent))",
              backdropFilter: "blur(4px)",
              border: "1px solid hsl(var(--primary) / 0.45)",
              boxShadow: "0 4px 16px rgba(15, 23, 42, 0.14)",
              fontSize: "12px",
              color: "hsl(var(--accent-foreground))"
            }}
          >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <CheckSquare size={14} />
            <span>{t("sftpSelectedCount")}: <strong>{selectedNames.size}</strong></span>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              onClick={handleBatchDownload}
              className="shadcn-btn shadcn-btn-outline"
              style={{ height: "26px", padding: "0 8px", fontSize: "11px", gap: "4px" }}
            >
              <Download size={12} />
              <span>{t("sftpBatchDownload")}</span>
            </button>
            <button
              onClick={handleBatchDelete}
              className="shadcn-btn shadcn-btn-outline"
              style={{ height: "26px", padding: "0 8px", fontSize: "11px", color: "hsl(var(--destructive))", gap: "4px" }}
            >
              <Trash2 size={12} />
              <span>{t("sftpBatchDelete")}</span>
            </button>
            <button
              onClick={() => setSelectedNames(new Set())}
              className="shadcn-btn shadcn-btn-ghost"
              style={{ height: "26px", padding: "0 8px", fontSize: "11px" }}
            >
              {t("sftpClearSelection")}
            </button>
          </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Conflict Modal */}
      <AnimatePresence>
        {conflictFiles && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 60,
              background: "rgba(0,0,0,0.72)",
              backdropFilter: "blur(6px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "20px"
            }}
          >
            <motion.div
              className="shadcn-card"
              initial={{ opacity: 0, scale: 0.94, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              style={{
                width: "440px",
                maxWidth: "100%",
                padding: "22px",
                borderRadius: "10px",
                background: "hsl(var(--popover))",
                border: "1px solid hsl(var(--primary) / 0.55)",
                boxShadow: "0 24px 48px -12px rgba(15, 23, 42, 0.35)"
              }}
            >
            <h3 style={{ margin: "0 0 10px", fontSize: "15px", color: "hsl(var(--foreground))", display: "flex", alignItems: "center", gap: "8px" }}>
              <AlertCircle size={18} style={{ color: "#f59e0b" }} />
              {t("sftpConflictTitle")}
            </h3>
            <p style={{ margin: "0 0 12px", fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>
              {t("sftpConflictDesc")}
            </p>
            <div style={{
              maxHeight: "120px",
              overflowY: "auto",
              background: "hsl(var(--secondary))",
              border: "1px solid hsl(var(--border))",
              padding: "8px 12px",
              borderRadius: "6px",
              marginBottom: "16px",
              fontSize: "12px",
              fontFamily: "monospace",
              color: "hsl(var(--foreground))"
            }}>
              {conflictFiles.existing.map((f, i) => (
                <div key={i} style={{ padding: "2px 0" }}>• {f}</div>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                onClick={() => setConflictFiles(null)}
                className="shadcn-btn shadcn-btn-outline"
                style={{ height: "32px", fontSize: "12px" }}
              >
                {t("cancelBtn")}
              </button>
              <button
                onClick={() => {
                  const toUpload = conflictFiles.pending.filter(f => !conflictFiles.existing.includes(f.name));
                  setConflictFiles(null);
                  executeBatchUpload(toUpload);
                }}
                className="shadcn-btn shadcn-btn-secondary"
                style={{ height: "32px", fontSize: "12px" }}
              >
                {t("sftpSkip")}
              </button>
              <button
                onClick={() => {
                  const toUpload = conflictFiles.pending;
                  setConflictFiles(null);
                  executeBatchUpload(toUpload);
                }}
                className="shadcn-btn shadcn-btn-primary"
                style={{ height: "32px", fontSize: "12px" }}
              >
                {t("sftpOverwrite")}
              </button>
            </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Mkdir inline input */}
      {mkdirMode && (
        <div className="shadcn-card" style={{ display: "flex", gap: "8px", alignItems: "center", padding: "10px 14px", borderRadius: "8px", marginTop: "6px" }}>
          <FolderPlus size={16} style={{ color: "#f59e0b" }} />
          <input
            autoFocus
            value={mkdirName}
            onChange={e => setMkdirName(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleMkdir(); if (e.key === "Escape") setMkdirMode(false); }}
            placeholder={t("sftpMkdirPlaceholder")}
            className="shadcn-input"
            style={{ flex: 1, height: "34px" }}
          />
          <button onClick={handleMkdir} className="shadcn-btn shadcn-btn-primary" style={{ padding: "6px 14px", height: "34px", fontSize: "12px" }}>
            ✓ {t("sftpCreate")}
          </button>
          <button onClick={() => setMkdirMode(false)} className="shadcn-btn shadcn-btn-outline" style={{ padding: "6px 10px", height: "34px" }}>
            ✕
          </button>
        </div>
      )}

      {/* Rename inline input */}
      {renameTarget && (
        <div className="shadcn-card" style={{ display: "flex", gap: "8px", alignItems: "center", padding: "10px 14px", borderRadius: "8px", marginTop: "6px" }}>
          <Pencil size={15} style={{ color: "hsl(var(--primary))" }} />
          <span style={{ fontSize: "12px", color: "hsl(var(--muted-foreground))" }}>
            {t("sftpRenamePrefix")}: <strong style={{ color: "hsl(var(--foreground))" }}>{renameTarget.name}</strong> →
          </span>
          <input
            autoFocus
            value={renameValue}
            onChange={e => setRenameValue(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleRenameSubmit(); if (e.key === "Escape") setRenameTarget(null); }}
            placeholder={t("sftpNewName")}
            className="shadcn-input"
            style={{ flex: 1, height: "34px" }}
          />
          <button onClick={handleRenameSubmit} className="shadcn-btn shadcn-btn-primary" style={{ padding: "6px 14px", height: "34px", fontSize: "12px" }}>
            ✓ {t("sftpConfirm")}
          </button>
          <button onClick={() => setRenameTarget(null)} className="shadcn-btn shadcn-btn-outline" style={{ padding: "6px 10px", height: "34px" }}>
            ✕
          </button>
        </div>
      )}

      {/* Files Table & Drag Drop Area */}
      <div
        ref={tableCardRef}
        className="sftp-table-card shadcn-card"
        style={{
          flex: 1,
          overflowY: "auto",
          position: "relative",
          borderRadius: "8px",
          marginTop: "10px",
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingOver(true);
        }}
        onDragLeave={() => setIsDraggingOver(false)}
        onDrop={handleDrop}
      >
        {/* Drag and Drop Overlay */}
        {isDraggingOver && (
          <div style={{
            position: "absolute",
            inset: 0,
            zIndex: 30,
            background: "hsl(var(--popover) / 0.92)",
            backdropFilter: "blur(4px)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "14px",
            color: "hsl(var(--foreground))",
            border: "2px dashed hsl(var(--primary))",
            borderRadius: "8px",
          }}>
            <UploadCloud size={48} style={{ color: "hsl(var(--primary))" }} />
            <div style={{ fontSize: "16px", fontWeight: 700 }}>{t("sftpDropZone")}</div>
            <div style={{ fontSize: "12px", opacity: 0.8 }}>{path}</div>
          </div>
        )}

        {loading ? (
          <div style={{ padding: "60px", textAlign: "center", color: "hsl(var(--muted-foreground))" }}>
            <RefreshCw size={26} className="is-spinning" style={{ margin: "0 auto 10px", color: "hsl(var(--muted-foreground))" }} />
            <div style={{ fontSize: "13px" }}>{t("monitorLoadingDiagnostics")}</div>
          </div>
        ) : filteredFiles.length === 0 ? (
          <div style={{ padding: "60px", textAlign: "center", color: "hsl(var(--muted-foreground))" }}>
            <Folder size={36} style={{ margin: "0 auto 10px", opacity: 0.4 }} />
            <div style={{ fontSize: "13px" }}>{searchQuery ? (lang === "zh" ? "没有找到匹配的文件" : "No matching files") : t("sftpEmpty")}</div>
          </div>
        ) : (
          <table className="sftp-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px", textAlign: "left" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid hsl(var(--border))", color: "hsl(var(--muted-foreground))", fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                <th style={{ padding: "10px 14px", width: "40px", textAlign: "center" }}>
                  <button
                    onClick={handleSelectAll}
                    style={{ background: "none", border: "none", cursor: "pointer", color: selectedNames.size > 0 ? "hsl(var(--primary))" : "hsl(var(--muted-foreground))", padding: 0 }}
                    title={t("sftpSelectAll")}
                  >
                    {selectedNames.size === filteredFiles.length && filteredFiles.length > 0 ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                </th>
                <th style={{ padding: "10px 14px" }}>{t("fileName")}</th>
                <th style={{ padding: "10px 14px", width: "95px" }}>{t("fileType")}</th>
                <th style={{ padding: "10px 14px", width: "95px" }}>{t("fileSize")}</th>
                <th style={{ padding: "10px 14px", width: "155px" }}>{t("fileTime")}</th>
                <th style={{ padding: "10px 14px", width: "170px", textAlign: "right" }}>{t("sftpActions")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredFiles.map((file) => {
                const isSelected = selectedFile?.name === file.name;
                const isChecked = selectedNames.has(file.name);
                return (
                  <tr
                    key={file.name}
                    className="sftp-row"
                    onClick={() => handleRowClick(file)}
                    onDoubleClick={() => handleRowDoubleClick(file)}
                    style={{
                      borderBottom: "1px solid hsl(var(--border))",
                      cursor: "pointer",
                      backgroundColor: isChecked ? "hsl(var(--primary) / 0.14)" : isSelected ? "hsl(var(--accent))" : "transparent",
                      transition: "background-color 0.12s ease"
                    }}
                    onMouseEnter={e => { if (!isSelected && !isChecked) e.currentTarget.style.backgroundColor = "hsl(var(--accent) / 0.35)"; }}
                    onMouseLeave={e => { if (!isSelected && !isChecked) e.currentTarget.style.backgroundColor = "transparent"; }}
                  >
                    <td style={{ padding: "9px 14px", textAlign: "center" }} onClick={e => e.stopPropagation()}>
                      <button
                        onClick={(e) => handleToggleSelect(file.name, e)}
                        style={{ background: "none", border: "none", cursor: "pointer", color: isChecked ? "hsl(var(--primary))" : "hsl(var(--muted-foreground))", padding: 0 }}
                      >
                        {isChecked ? <CheckSquare size={14} /> : <Square size={14} />}
                      </button>
                    </td>
                    <td style={{ padding: "9px 14px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "9px" }}>
                        <span style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
                          {renderFileIcon(file)}
                        </span>
                        <span style={{
                          fontWeight: file.type === "dir" ? 600 : 400,
                          color: file.type === "dir" ? "#d97706" : "hsl(var(--foreground))",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap"
                        }}>
                          {file.name}
                        </span>
                        {file.type === "symlink" && file.linkTarget && (
                          <span style={{ fontSize: "10px", color: "hsl(var(--muted-foreground))", fontFamily: "monospace" }}>
                            → {file.linkTarget}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "9px 14px", color: "hsl(var(--muted-foreground))", fontSize: "11px" }}>
                      {file.type === "dir" ? t("sftpDirectory") : file.type === "symlink" ? t("sftpSymlink") : t("sftpFile")}
                    </td>
                    <td style={{ padding: "9px 14px", color: "hsl(var(--muted-foreground))", fontFamily: "monospace", fontSize: "11px" }}>
                      {file.type === "dir" ? "—" : formatBytes(file.size)}
                    </td>
                    <td style={{ padding: "9px 14px", color: "hsl(var(--muted-foreground))", fontSize: "11px" }}>
                      {new Date(file.mtime * 1000).toLocaleString()}
                    </td>
                    <td style={{ padding: "6px 14px", textAlign: "right" }}>
                      <div style={{ display: "flex", gap: "4px", justifyContent: "flex-end", alignItems: "center" }} onClick={e => e.stopPropagation()}>
                        {/* Edit file */}
                        {(file.type === "file" || file.type === "symlink") && (
                          <button
                            title={t("sftpEdit")}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onOpenFile) {
                                onOpenFile(path === "/" ? `/${file.name}` : `${path}/${file.name}`);
                              }
                            }}
                            className="shadcn-btn shadcn-btn-ghost"
                            style={{ height: "26px", padding: "0 6px", fontSize: "11px", gap: "3px" }}
                          >
                            <ExternalLink size={12} />
                            <span>{t("sftpEdit")}</span>
                          </button>
                        )}
                        {/* Download file */}
                        {(file.type === "file" || file.type === "symlink") && (
                          <button
                            title={t("sftpDownload")}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownload(file);
                            }}
                            className="shadcn-btn shadcn-btn-ghost"
                            style={{ height: "26px", padding: "0 6px", fontSize: "11px", gap: "3px" }}
                          >
                            <Download size={12} />
                            <span>{t("sftpDownload")}</span>
                          </button>
                        )}
                        {/* Rename */}
                        <button
                          title={t("sftpRename")}
                          onClick={() => { setRenameTarget(file); setRenameValue(file.name); }}
                          className="shadcn-btn shadcn-btn-ghost"
                          style={{ height: "26px", padding: "0 6px", fontSize: "11px", gap: "3px" }}
                        >
                          <Pencil size={12} />
                          <span>{t("sftpRename")}</span>
                        </button>
                        {/* Delete */}
                        <button
                          title={t("sftpDelete")}
                          onClick={() => handleDelete(file)}
                          className="shadcn-btn shadcn-btn-ghost"
                          style={{ height: "26px", padding: "0 6px", fontSize: "11px", color: "hsl(var(--destructive))", gap: "3px" }}
                        >
                          <Trash2 size={12} />
                          <span>{t("sftpDelete")}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Floating Transfer Queue Drawer */}
      <AnimatePresence>
        {transfers.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ type: "spring", damping: 26, stiffness: 360 }}
            style={{
              position: "absolute",
              right: "16px",
              bottom: "16px",
              width: "380px",
              maxWidth: "calc(100% - 32px)",
              zIndex: 50,
              borderRadius: "8px",
              background: "hsl(var(--popover))",
              border: "1px solid hsl(var(--border))",
              boxShadow: "0 12px 32px -4px rgba(15, 23, 42, 0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden"
            }}
          >
          {/* Drawer Header */}
          <div style={{
            padding: "8px 12px",
            background: "hsl(var(--secondary))",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: isTransfersExpanded ? "1px solid hsl(var(--border))" : "none"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
              <UploadCloud size={15} style={{ color: "hsl(var(--primary))" }} />
              <span>{t("sftpTransfers")}</span>
              <span style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))", fontWeight: 400 }}>
                ({completedTransfersCount}/{transfers.length})
                {activeTransfersCount > 0 && ` · ${totalActivePercent}%`}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              {activeTransfersCount === 0 && (
                <button
                  onClick={handleClearCompletedTransfers}
                  className="shadcn-btn shadcn-btn-ghost"
                  style={{ height: "24px", padding: "0 6px", fontSize: "11px", color: "hsl(var(--muted-foreground))" }}
                  title="Clear finished"
                >
                  <Trash2 size={12} />
                </button>
              )}
              <button
                onClick={() => setIsTransfersExpanded(!isTransfersExpanded)}
                className="shadcn-btn shadcn-btn-ghost"
                style={{ height: "24px", width: "24px", padding: 0, color: "hsl(var(--muted-foreground))" }}
              >
                {isTransfersExpanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
              </button>
            </div>
          </div>

          {/* Drawer Body */}
          {isTransfersExpanded && (
            <div style={{ maxHeight: "220px", overflowY: "auto", padding: "6px 8px", background: "hsl(var(--popover))" }}>
              {transfers.map(item => (
                <div key={item.id} style={{
                  padding: "8px",
                  borderRadius: "6px",
                  background: "hsl(var(--card))",
                  marginBottom: "6px",
                  border: "1px solid hsl(var(--border))"
                }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "4px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {item.status === "done" && <CheckCircle2 size={13} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />}
                      {item.status === "error" && <AlertCircle size={13} style={{ color: "#f87171", flexShrink: 0 }} />}
                      {item.status === "aborted" && <XCircle size={13} style={{ color: "hsl(var(--muted-foreground))", flexShrink: 0 }} />}
                      {(item.status === "uploading" || item.status === "downloading") && (
                        item.direction === "download"
                          ? <Download size={12} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />
                          : <RefreshCw size={12} className="is-spinning" style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />
                      )}
                      <span style={{ fontSize: "12px", color: "hsl(var(--foreground))", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {item.name}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))" }}>
                        {formatBytes(item.size)}
                      </span>
                      {(item.status === "uploading" || item.status === "downloading") && (
                        <button
                          onClick={() => handleCancelTransfer(item.id)}
                          style={{ background: "none", border: "none", color: "#f87171", cursor: "pointer", padding: "1px" }}
                          title={t("cancelBtn")}
                        >
                          <X size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div style={{
                    width: "100%",
                    height: "4px",
                    background: "hsl(var(--secondary))",
                    borderRadius: "2px",
                    overflow: "hidden",
                    marginBottom: "4px"
                  }}>
                    <div style={{
                      height: "100%",
                      width: `${item.percent}%`,
                      background: item.status === "error" ? "#f87171" : item.status === "aborted" ? "#64748b" : "hsl(var(--primary))",
                      transition: "width 0.2s ease"
                    }} />
                  </div>

                  {/* Subtext info */}
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "hsl(var(--muted-foreground))" }}>
                    <span>
                      {(item.status === "uploading" || item.status === "downloading") && `${item.direction === "download" ? "↓" : "↑"} ${item.percent}% ${item.speed ? `· ${item.speed}` : ""}`}
                      {item.status === "done" && <span style={{ color: "hsl(var(--primary))" }}>{item.direction === "download" ? "↓ " : "↑ "}{t("sftpTransferCompleted")}</span>}
                      {item.status === "error" && <span style={{ color: "#f87171" }}>{item.error || t("sftpTransferFailed")}</span>}
                      {item.status === "aborted" && t("sftpTransferAborted")}
                    </span>
                    {(item.status === "uploading" || item.status === "downloading") && (
                      <span>{formatBytes(item.loaded)} / {formatBytes(item.size)}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-app Batch Delete Confirm Dialog */}
      <AnimatePresence>
        {batchDeleteConfirmCount !== null && (
          <motion.div
            className="modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onMouseDown={e => {
              if (e.currentTarget === e.target) setBatchDeleteConfirmCount(null);
            }}
          >
            <motion.div
              className="shadcn-card confirm-modal-card"
              role="dialog"
              aria-modal="true"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.16 }}
              style={{ width: "380px", padding: "22px", background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
                <div style={{
                  width: "32px", height: "32px", borderRadius: "8px",
                  background: "rgba(239, 68, 68, 0.14)", color: "#f87171",
                  display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                }}>
                  <Trash2 size={16} />
                </div>
                <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 600, color: "hsl(var(--foreground))" }}>
                  {t("sftpBatchDelete")}
                </h3>
              </div>
              <p style={{ margin: "0 0 18px 0", fontSize: "13px", color: "hsl(var(--muted-foreground))", lineHeight: 1.5 }}>
                {t("sftpConfirmBatchDelete").replace("{count}", String(batchDeleteConfirmCount))}
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  className="shadcn-btn shadcn-btn-outline"
                  style={{ height: "32px", padding: "0 14px", fontSize: "12px" }}
                  onClick={() => setBatchDeleteConfirmCount(null)}
                >
                  {t("cancelBtn")}
                </button>
                <button
                  type="button"
                  className="shadcn-btn shadcn-btn-danger"
                  style={{ height: "32px", padding: "0 14px", fontSize: "12px" }}
                  onClick={() => void executeBatchDelete()}
                >
                  {t("confirmDeleteBtn")}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Helper: render file icon using Lucide icons
function renderFileIcon(file: SftpFile) {
  if (file.type === "dir") {
    return <Folder size={16} style={{ color: "#f59e0b" }} />;
  }
  if (file.type === "symlink") {
    return <LinkIcon size={15} style={{ color: "#38bdf8" }} />;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (["js", "ts", "tsx", "jsx", "py", "go", "rs", "java", "c", "cpp", "h", "sh", "bash", "html", "css", "json", "yaml", "yml", "toml", "sql"].includes(ext)) {
    return <FileCode size={15} style={{ color: "#3b82f6" }} />;
  }
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) {
    return <FileImage size={15} style={{ color: "#10b981" }} />;
  }
  if (["zip", "tar", "gz", "tgz", "rar", "7z", "bz2"].includes(ext)) {
    return <FileArchive size={15} style={{ color: "#a855f7" }} />;
  }
  if (["md", "txt", "log", "conf", "cfg", "env", "ini"].includes(ext)) {
    return <FileText size={15} style={{ color: "#64748b" }} />;
  }
  return <File size={15} style={{ color: "hsl(var(--muted-foreground))" }} />;
}

// Helper: format bytes
function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
