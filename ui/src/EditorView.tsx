import { useCallback, useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import { Save, FileCode, X, Check } from "lucide-react";
import { translations, type Language } from "./i18n";

interface EditorViewProps {
  sessionId: string;
  filePath: string;
  lang?: Language;
  monacoTheme?: "vs-dark" | "light";
  onClose: () => void;
}

const API_BASE = "";
const MAX_EDITOR_FILE_BYTES = 5 * 1024 * 1024; // 5MB safety cap for in-browser editing

function looksLikeBinary(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 8192);
  for (let i = 0; i < sampleLen; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

export function EditorView({ sessionId, filePath, lang = "zh", monacoTheme = "vs-dark", onClose }: EditorViewProps) {
  const t = useCallback(
    (key: keyof typeof translations["en"]): string =>
      translations[lang][key] || translations["en"][key] || "",
    [lang],
  );
  const [content, setContent] = useState<string>("");
  const [docStats, setDocStats] = useState<{ lines: number; chars: number }>({ lines: 1, chars: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string>("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "" }>({ msg: "", type: "" });
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const initialContentRef = useRef<string>("");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const langRef = useRef<Language>(lang);
  const saveHandlerRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  const showToast = useCallback((msg: string, type: "success" | "error") => {
    setToast({ msg, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast({ msg: "", type: "" }), 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const fetchFile = async () => {
      setLoading(true);
      setBlockedReason("");
      setConfirmClose(false);
      try {
        const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/sftp/download?path=${encodeURIComponent(filePath)}`, {
          signal: controller.signal
        });
        if (!res.ok) throw new Error("Failed to load file");

        const contentLengthHeader = res.headers.get("Content-Length");
        if (contentLengthHeader) {
          const expectedBytes = Number(contentLengthHeader);
          if (Number.isFinite(expectedBytes) && expectedBytes > MAX_EDITOR_FILE_BYTES) {
            controller.abort();
            setContent("");
            initialContentRef.current = "";
            setIsDirty(false);
            setBlockedReason(translations[langRef.current].editorFileTooLarge);
            setLoading(false);
            return;
          }
        }

        const buffer = await res.arrayBuffer();
        if (controller.signal.aborted) return;

        if (buffer.byteLength > MAX_EDITOR_FILE_BYTES) {
          setContent("");
          initialContentRef.current = "";
          setIsDirty(false);
          setBlockedReason(translations[langRef.current].editorFileTooLarge);
          return;
        }

        const bytes = new Uint8Array(buffer);
        if (looksLikeBinary(bytes)) {
          setContent("");
          initialContentRef.current = "";
          setIsDirty(false);
          setBlockedReason(translations[langRef.current].editorBinaryUnsupported);
          return;
        }

        const text = new TextDecoder("utf-8").decode(bytes);
        setContent(text);
        setDocStats({ lines: text.split("\n").length, chars: text.length });
        initialContentRef.current = text;
        setIsDirty(false);
      } catch (error: unknown) {
        if (error instanceof Error && error.name === "AbortError") return;
        showToast(translations[langRef.current].editorLoadFailed, "error");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    fetchFile();
    return () => controller.abort();
  }, [sessionId, filePath, showToast]);

  const handleSave = useCallback(async () => {
    if (!editorRef.current || loading || blockedReason || saving) return;
    const value = editorRef.current.getValue();
    setSaving(true);
    try {
      const formData = new FormData();
      const fileName = filePath.split("/").pop() || "file";
      const blob = new Blob([value], { type: "text/plain;charset=utf-8" });
      formData.append("file", blob, fileName);

      const res = await fetch(`${API_BASE}/api/sessions/${sessionId}/sftp/upload?path=${encodeURIComponent(filePath)}`, {
        method: "POST",
        body: formData,
      });
      if (res.ok) {
        initialContentRef.current = value;
        setIsDirty(false);
        setConfirmClose(false);
        showToast(t("editorSavedToast"), "success");
      } else {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || `Save failed (${res.status})`);
      }
    } catch {
      showToast(t("editorSaveFailed"), "error");
    } finally {
      setSaving(false);
    }
  }, [blockedReason, filePath, loading, saving, sessionId, showToast, t]);

  useEffect(() => {
    saveHandlerRef.current = handleSave;
  }, [handleSave]);

  const handleEditorDidMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;

    // Always invoke latest save handler via ref to prevent stale closure writes across file switches
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      void saveHandlerRef.current();
    });

    // Track content change
    editor.onDidChangeModelContent(() => {
      const val = editor.getValue();
      setIsDirty(val !== initialContentRef.current);
      setDocStats({ lines: val.split("\n").length, chars: val.length });
    });
  };

  const handleRequestClose = () => {
    if (isDirty && !confirmClose) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  const fileName = filePath.split("/").pop() || "";
  const linesCount = docStats.lines;
  const charsCount = docStats.chars;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", backgroundColor: "hsl(var(--background))", borderLeft: "1px solid hsl(var(--border))", position: "relative" }}>
      {/* Editor Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 12px", height: "42px", minHeight: "42px", borderBottom: "1px solid hsl(var(--border))", background: "hsl(var(--card))" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
          <FileCode size={16} style={{ color: "hsl(var(--primary))", flexShrink: 0 }} />
          <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
            <span style={{ fontWeight: 650, fontSize: "13px", color: "hsl(var(--foreground))", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {fileName}
            </span>
            {isDirty ? (
              <span style={{
                fontSize: "10px",
                padding: "1px 6px",
                borderRadius: "999px",
                background: "rgba(245, 158, 11, 0.15)",
                color: "#fbbf24",
                border: "1px solid rgba(245, 158, 11, 0.3)",
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: "3px"
              }}>
                ● {t("editorUnsaved")}
              </span>
            ) : (
              <span style={{
                fontSize: "10px",
                padding: "1px 6px",
                borderRadius: "999px",
                background: "rgba(16, 185, 129, 0.1)",
                color: "#34d399",
                border: "1px solid rgba(16, 185, 129, 0.2)",
                display: "inline-flex",
                alignItems: "center",
                gap: "2px"
              }}>
                <Check size={10} /> {t("editorSynced")}
              </span>
            )}
          </div>
          <span style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))", fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={filePath}>
            {filePath}
          </span>
        </div>

        {/* Action buttons */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
          <div className="tabular-nums" style={{ fontSize: "11px", color: "hsl(var(--muted-foreground))", fontFamily: "monospace", paddingRight: "4px" }}>
            {linesCount} {t("editorLines")} · {charsCount} {t("editorChars")}
          </div>
          <button
            onClick={() => void handleSave()}
            disabled={loading || saving || !isDirty || Boolean(blockedReason)}
            className="shadcn-btn shadcn-btn-primary"
            style={{
              padding: "4px 12px",
              height: "28px",
              fontSize: "11px",
              gap: "5px",
              background: isDirty && !blockedReason ? "hsl(var(--primary))" : "hsl(var(--secondary))",
              borderColor: isDirty && !blockedReason ? "hsl(var(--primary))" : "hsl(var(--border))",
              color: isDirty && !blockedReason ? "hsl(var(--primary-foreground))" : "hsl(var(--muted-foreground))",
            }}
            title="Ctrl+S"
          >
            <Save size={13} />
            {saving ? t("editorSaving") : t("editorSaveBtn")}
          </button>
          <button
            onClick={handleRequestClose}
            className="shadcn-btn shadcn-btn-ghost"
            style={{ width: "28px", height: "28px", padding: 0, color: "hsl(var(--muted-foreground))" }}
            title={t("editorClose")}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {confirmClose && isDirty && (
        <div style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "8px 12px",
          background: "rgba(245, 158, 11, 0.12)",
          borderBottom: "1px solid rgba(245, 158, 11, 0.28)",
          fontSize: "12px",
          color: "#fde68a",
        }}>
          <span>{t("editorUnsavedConfirm")}</span>
          <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
            <button
              type="button"
              className="shadcn-btn shadcn-btn-ghost"
              style={{ height: "24px", padding: "0 8px", fontSize: "11px", color: "#e2e8f0" }}
              onClick={() => setConfirmClose(false)}
            >
              {t("editorKeepEditing")}
            </button>
            <button
              type="button"
              className="shadcn-btn shadcn-btn-primary"
              style={{ height: "24px", padding: "0 10px", fontSize: "11px", background: "#b91c1c", borderColor: "#ef4444", color: "#fff" }}
              onClick={onClose}
            >
              {t("editorDiscardClose")}
            </button>
          </div>
        </div>
      )}

      {/* Editor Body */}
      <div style={{ flex: 1, position: "relative" }}>
        {blockedReason ? (
          <div style={{
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "10px",
            padding: "24px",
            textAlign: "center",
            color: "hsl(var(--foreground))",
            fontSize: "13px",
          }}>
            <FileCode size={28} style={{ color: "#f59e0b" }} />
            <p style={{ margin: 0, maxWidth: "360px", lineHeight: 1.5 }}>{blockedReason}</p>
          </div>
        ) : (
          <Editor
            height="100%"
            theme={monacoTheme}
            path={filePath}
            value={content}
            loading={null}
            onMount={handleEditorDidMount}
            options={{
              readOnly: loading,
              minimap: { enabled: false },
              fontSize: 13,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
              scrollBeyondLastLine: false,
              wordWrap: "on",
              padding: { top: 12, bottom: 12 },
              lineNumbersMinChars: 3,
              renderLineHighlight: "all",
              smoothScrolling: true,
            }}
          />
        )}
        {loading && (
          <div className="editor-loading-overlay">
            {t("editorLoadingRemote")}
          </div>
        )}
      </div>

      {/* Toast Notification */}
      {toast.msg && (
        <div style={{
          position: "absolute", bottom: "18px", right: "18px",
          backgroundColor: toast.type === "error" ? "#ef4444" : "#10b981",
          color: "white", padding: "6px 14px", borderRadius: "6px", fontSize: "12px", fontWeight: 500,
          boxShadow: "0 8px 24px rgba(0,0,0,0.3)", zIndex: 50,
          display: "flex", alignItems: "center", gap: "6px",
        }}>
          {toast.type === "success" ? <Check size={14} /> : null}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
