"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLocale } from "@/lib/i18n/locale-context";

export interface SourceFileEntry {
  path: string;
  size: number;
  binary: boolean;
}

export interface SourceTreeResponse {
  modelVersionId: string;
  snapshotId: string;
  repositoryUrl?: string | null;
  rootLabel: string;
  files: SourceFileEntry[];
  truncated: boolean;
}

export interface SourceFileResponse {
  modelVersionId: string;
  path: string;
  language: string;
  size: number;
  truncated: boolean;
  redacted: boolean;
  content: string;
}

export interface SourceTreeNode {
  name: string;
  path: string;
  kind: "folder" | "file";
  size?: number;
  binary?: boolean;
  children?: SourceTreeNode[];
}

export function buildSourceTree(files: SourceFileEntry[]): SourceTreeNode[] {
  const root: SourceTreeNode = { name: "", path: "", kind: "folder", children: [] };

  for (const file of files) {
    const normalized = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized) continue;
    const parts = normalized.split("/").filter(Boolean);
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const isLast = i === parts.length - 1;
      const nodePath = parts.slice(0, i + 1).join("/");
      const children = current.children ?? (current.children = []);
      if (isLast) {
        children.push({
          name: part,
          path: nodePath,
          kind: "file",
          size: file.size,
          binary: file.binary,
        });
      } else {
        let folder = children.find((child) => child.kind === "folder" && child.name === part);
        if (!folder) {
          folder = { name: part, path: nodePath, kind: "folder", children: [] };
          children.push(folder);
        }
        current = folder;
      }
    }
  }

  const sortNodes = (nodes: SourceTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
      return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
    for (const node of nodes) {
      if (node.children) sortNodes(node.children);
    }
  };
  sortNodes(root.children ?? []);
  const compactNodes = (nodes: SourceTreeNode[]): SourceTreeNode[] =>
    nodes.map((node) => {
      if (node.kind !== "folder" || !node.children) return node;
      const compactedChildren = compactNodes(node.children);
      if (compactedChildren.length === 1 && compactedChildren[0]!.kind === "folder") {
        const only = compactedChildren[0]!;
        return {
          ...only,
          name: `${node.name}/${only.name}`,
        };
      }
      return { ...node, children: compactedChildren };
    });
  return compactNodes(root.children ?? []);
}

export function pickDefaultSourceFile(files: SourceFileEntry[]): string | null {
  const readable = files.filter((f) => !f.binary);
  if (readable.length === 0) return null;

  const readme = readable.find((f) => /^readme(\.md)?$/i.test(f.path));
  if (readme) return readme.path;

  const compose = readable.find((f) => /^docker-compose\.(yml|yaml)$/i.test(f.path));
  if (compose) return compose.path;

  return readable[0]!.path;
}

const KEYWORDS_BY_LANG: Record<string, Set<string>> = {
  java: new Set([
    "package", "import", "public", "private", "protected", "class", "interface", "record", "enum",
    "extends", "implements", "static", "final", "void", "return", "new", "if", "else", "for",
    "while", "switch", "case", "try", "catch", "finally", "throw", "throws", "boolean", "int",
    "long", "double", "float", "null", "true", "false", "this", "super", "var",
  ]),
  csharp: new Set([
    "using", "namespace", "public", "private", "protected", "internal", "class", "interface",
    "record", "struct", "enum", "static", "readonly", "sealed", "async", "await", "void", "return",
    "new", "if", "else", "for", "foreach", "while", "switch", "case", "try", "catch", "finally",
    "throw", "var", "string", "int", "bool", "null", "true", "false", "this", "base", "get", "set",
  ]),
  typescript: new Set([
    "import", "export", "from", "const", "let", "var", "function", "return", "async", "await",
    "if", "else", "for", "while", "switch", "case", "try", "catch", "finally", "throw", "new",
    "type", "interface", "class", "extends", "implements", "true", "false", "null", "undefined",
  ]),
  javascript: new Set([
    "import", "export", "from", "const", "let", "var", "function", "return", "async", "await",
    "if", "else", "for", "while", "switch", "case", "try", "catch", "finally", "throw", "new",
    "class", "extends", "true", "false", "null", "undefined",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE", "CREATE",
    "TABLE", "ALTER", "DROP", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "AND", "OR", "NOT", "NULL",
    "ORDER", "BY", "GROUP", "LIMIT", "AS", "PRIMARY", "KEY", "INDEX", "UNIQUE",
  ]),
  dockerfile: new Set([
    "FROM", "RUN", "CMD", "ENTRYPOINT", "COPY", "ADD", "WORKDIR", "ENV", "ARG", "EXPOSE",
    "USER", "LABEL", "VOLUME", "HEALTHCHECK", "AS",
  ]),
  python: new Set([
    "import", "from", "def", "class", "return", "if", "elif", "else", "for", "while", "try",
    "except", "finally", "with", "as", "pass", "None", "True", "False", "and", "or", "not",
  ]),
};

function highlightLine(line: string, language: string): ReactNode {
  const trimmed = line.trimStart();
  if (
    (language === "yaml" || language === "dockerfile" || language === "shell" || language === "python" || language === "properties") &&
    trimmed.startsWith("#")
  ) {
    return <span className="text-[#6a9955]">{line}</span>;
  }
  if (
    ["java", "csharp", "typescript", "javascript", "go", "kotlin", "groovy", "css"].includes(language) &&
    trimmed.startsWith("//")
  ) {
    return <span className="text-[#6a9955]">{line}</span>;
  }
  if (language === "yaml" || language === "properties") {
    const m = line.match(/^(\s*[\w.\-\/]+)(\s*[:=])(.*)$/);
    if (m) {
      return (
        <>
          <span className="text-[#9cdcfe]">{m[1]}</span>
          <span className="text-[#d4d4d4]">{m[2]}</span>
          <span className="text-[#ce9178]">{m[3]}</span>
        </>
      );
    }
    return line;
  }
  if (language === "json") {
    const parts: ReactNode[] = [];
    const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?)\b/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > last) parts.push(line.slice(last, match.index));
      if (match[1] !== undefined) {
        parts.push(
          <span key={match.index} className={match[2] ? "text-[#9cdcfe]" : "text-[#ce9178]"}>
            {match[1]}
          </span>,
        );
        if (match[2]) parts.push(match[2]);
      } else if (match[3] !== undefined) {
        parts.push(
          <span key={match.index} className="text-[#569cd6]">
            {match[3]}
          </span>,
        );
      } else if (match[4] !== undefined) {
        parts.push(
          <span key={match.index} className="text-[#b5cea8]">
            {match[4]}
          </span>,
        );
      }
      last = regex.lastIndex;
    }
    if (last < line.length) parts.push(line.slice(last));
    return parts.length > 0 ? parts : line;
  }

  const keywords = KEYWORDS_BY_LANG[language];
  if (!keywords) return line;

  const parts: ReactNode[] = [];
  const tokenRegex =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|@[A-Za-z_]\w*|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?\b|\/\/.*$)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > last) parts.push(line.slice(last, match.index));
    const tok = match[0];
    if (tok.startsWith("//")) {
      parts.push(
        <span key={match.index} className="text-[#6a9955]">
          {tok}
        </span>,
      );
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      parts.push(
        <span key={match.index} className="text-[#ce9178]">
          {tok}
        </span>,
      );
    } else if (tok.startsWith("@")) {
      parts.push(
        <span key={match.index} className="text-[#dcdcaa]">
          {tok}
        </span>,
      );
    } else if (/^\d/.test(tok)) {
      parts.push(
        <span key={match.index} className="text-[#b5cea8]">
          {tok}
        </span>,
      );
    } else if (keywords.has(tok) || (language === "sql" && keywords.has(tok.toUpperCase())) || (language === "dockerfile" && keywords.has(tok.toUpperCase()))) {
      parts.push(
        <span key={match.index} className="text-[#569cd6]">
          {tok}
        </span>,
      );
    } else {
      parts.push(tok);
    }
    last = tokenRegex.lastIndex;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts.length > 0 ? parts : line;
}

function fileIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".yml") || lower.endsWith(".yaml")) {
    return <FileJson className="size-3.5 shrink-0 text-amber-400" aria-hidden="true" />;
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return <FileText className="size-3.5 shrink-0 text-sky-400" aria-hidden="true" />;
  }
  return <FileCode2 className="size-3.5 shrink-0 text-emerald-400" aria-hidden="true" />;
}

export function SourceCodeViewerDialog({
  open,
  onOpenChange,
  modelId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modelId: string;
  title?: string | undefined;
}) {
  const { t } = useLocale();
  const [tree, setTree] = useState<SourceTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => new Set());
  const [fileData, setFileData] = useState<SourceFileResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(340);
  const [dialogSize, setDialogSize] = useState<{ width: number; height: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const startSidebarResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = sidebarWidth;
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const onMove = (moveEvent: PointerEvent) => {
        const next = Math.min(640, Math.max(220, startWidth + (moveEvent.clientX - startX)));
        setSidebarWidth(next);
      };
      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [sidebarWidth],
  );

  const startDialogResize = useCallback(
    (edge: "e" | "w" | "s" | "n" | "se", event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      const rect = dialogRef.current?.getBoundingClientRect();
      if (!rect) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const startWidth = rect.width;
      const startHeight = rect.height;
      const maxW = Math.floor(window.innerWidth * 0.98);
      const maxH = Math.floor(window.innerHeight * 0.96);
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor =
        edge === "se" ? "nwse-resize" : edge === "e" || edge === "w" ? "ew-resize" : "ns-resize";
      document.body.style.userSelect = "none";
      const onMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        let nextW = startWidth;
        let nextH = startHeight;
        if (edge === "e" || edge === "se") nextW = startWidth + dx * 2;
        if (edge === "w") nextW = startWidth - dx * 2;
        if (edge === "s" || edge === "se") nextH = startHeight + dy * 2;
        if (edge === "n") nextH = startHeight - dy * 2;
        setDialogSize({
          width: Math.min(maxW, Math.max(680, Math.round(nextW))),
          height: Math.min(maxH, Math.max(440, Math.round(nextH))),
        });
      };
      const onUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [],
  );

  useEffect(() => {
    if (!open || !modelId) return;
    let cancelled = false;
    setTreeLoading(true);
    setTreeError(null);
    setTree(null);
    setSelectedPath(null);
    setFileData(null);
    setFileError(null);

    fetch(`/api/backend/analyzer/models/${encodeURIComponent(modelId)}/source/tree`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            json?.message ||
              (res.status === 404
                ? t(
                    "Source archive is no longer available on server.",
                    "Kho mã nguồn gốc hiện không còn lưu trên máy chủ.",
                  )
                : t("Could not load repository file tree.", "Không thể tải cây thư mục mã nguồn.")),
          );
        }
        return (json?.data ?? json) as SourceTreeResponse;
      })
      .then((data) => {
        if (cancelled) return;
        setTree(data);
        const topFolders = new Set<string>();
        for (const node of buildSourceTree(data.files)) {
          if (node.kind === "folder") topFolders.add(node.path);
        }
        setExpandedFolders(topFolders);
        const initial = pickDefaultSourceFile(data.files);
        if (initial) setSelectedPath(initial);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTreeError(
            err instanceof Error
              ? err.message
              : t("Could not load repository file tree.", "Không thể tải cây thư mục mã nguồn."),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setTreeLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, modelId, t]);

  useEffect(() => {
    if (!open || !modelId || !selectedPath) return;
    let cancelled = false;
    setFileLoading(true);
    setFileError(null);
    setCopied(false);

    fetch(
      `/api/backend/analyzer/models/${encodeURIComponent(modelId)}/source/file?path=${encodeURIComponent(selectedPath)}`,
      { cache: "no-store" },
    )
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            json?.message || t("Could not load file content.", "Không thể đọc nội dung tệp này."),
          );
        }
        return (json?.data ?? json) as SourceFileResponse;
      })
      .then((data) => {
        if (!cancelled) setFileData(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFileData(null);
          setFileError(
            err instanceof Error
              ? err.message
              : t("Could not load file content.", "Không thể đọc nội dung tệp này."),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setFileLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, modelId, selectedPath, t]);

  const filteredFiles = useMemo(() => {
    const all = tree?.files ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((f) => f.path.toLowerCase().includes(q));
  }, [tree, search]);

  const treeNodes = useMemo(() => buildSourceTree(filteredFiles), [filteredFiles]);

  const lines = useMemo(() => {
    if (!fileData?.content) return [];
    return fileData.content.split(/\r?\n/);
  }, [fileData]);

  const toggleFolder = (folderPath: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const handleCopy = async () => {
    if (!fileData?.content) return;
    try {
      await navigator.clipboard.writeText(fileData.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors.
    }
  };

  const renderNodes = (nodes: SourceTreeNode[], depth = 0): ReactNode => {
    const forceExpand = Boolean(search.trim());
    return nodes.map((node) => {
      if (node.kind === "folder") {
        const isOpen = forceExpand || expandedFolders.has(node.path);
        return (
          <div key={node.path}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft: `${depth * 10 + 8}px` }}
              title={node.path}
              className="flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-xs text-[#cccccc] hover:bg-[#2a2d2e]"
            >
              {isOpen ? (
                <ChevronDown className="size-3.5 shrink-0 text-[#858585]" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-[#858585]" aria-hidden="true" />
              )}
              {isOpen ? (
                <FolderOpen className="size-3.5 shrink-0 text-[#dcb67a]" aria-hidden="true" />
              ) : (
                <Folder className="size-3.5 shrink-0 text-[#dcb67a]" aria-hidden="true" />
              )}
              <span className="min-w-0 truncate">{node.name}</span>
            </button>
            {isOpen && node.children ? renderNodes(node.children, depth + 1) : null}
          </div>
        );
      }

      const active = selectedPath === node.path;
      return (
        <button
          key={node.path}
          type="button"
          disabled={node.binary}
          onClick={() => setSelectedPath(node.path)}
          style={{ paddingLeft: `${depth * 10 + 22}px` }}
          title={node.binary ? t("Binary file", "Tệp nhị phân") : node.path}
          className={`flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-xs transition-colors ${
            node.binary
              ? "cursor-not-allowed text-[#6b7280] opacity-60"
              : active
                ? "bg-[#094771] font-medium text-white"
                : "text-[#cccccc] hover:bg-[#2a2d2e]"
          }`}
        >
          {fileIcon(node.name)}
          <span className="min-w-0 truncate">{node.name}</span>
        </button>
      );
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={dialogRef}
        style={
          dialogSize
            ? { width: `${dialogSize.width}px`, height: `${dialogSize.height}px`, maxWidth: "98vw", maxHeight: "96vh" }
            : undefined
        }
        className="flex h-[90vh] max-h-[96vh] w-[92vw] max-w-[92vw] flex-col gap-0 overflow-hidden border-[#3c3c3c] bg-[#1e1e1e] p-0 text-[#d4d4d4] [color-scheme:dark] sm:max-w-[92vw]"
      >
        {/* Outer edge & corner resize handles */}
        <div
          aria-hidden="true"
          onPointerDown={(e) => startDialogResize("e", e)}
          className="absolute inset-y-2 right-0 z-20 hidden w-1.5 cursor-ew-resize md:block"
        />
        <div
          aria-hidden="true"
          onPointerDown={(e) => startDialogResize("w", e)}
          className="absolute inset-y-2 left-0 z-20 hidden w-1.5 cursor-ew-resize md:block"
        />
        <div
          aria-hidden="true"
          onPointerDown={(e) => startDialogResize("s", e)}
          className="absolute inset-x-2 bottom-0 z-20 hidden h-1.5 cursor-ns-resize md:block"
        />
        <div
          aria-hidden="true"
          onPointerDown={(e) => startDialogResize("n", e)}
          className="absolute inset-x-2 top-0 z-20 hidden h-1.5 cursor-ns-resize md:block"
        />
        <div
          aria-hidden="true"
          onPointerDown={(e) => startDialogResize("se", e)}
          className="absolute bottom-0 right-0 z-30 hidden size-3.5 cursor-nwse-resize md:block"
          title={t("Drag to resize", "Kéo để thay đổi kích thước")}
        />
        <DialogHeader className="shrink-0 border-b border-[#3c3c3c] bg-[#252526] px-4 py-3 pr-14">
          <DialogTitle className="flex items-center gap-2 text-sm font-semibold text-white">
            <Code2 className="size-4 text-sky-400" aria-hidden="true" />
            <span>
              {title || tree?.rootLabel || t("Repository source code", "Mã nguồn Repository")}
            </span>
            {tree && (
              <Badge
                variant="outline"
                className="border-[#3c3c3c] bg-[#1e1e1e] font-mono text-[10px] font-normal text-[#9cdcfe]"
              >
                {tree.files.length} {t("files", "tệp")}
                {tree.truncated ? "+" : ""}
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription className="truncate text-xs text-[#9d9d9d]">
            {tree?.repositoryUrl
              ? tree.repositoryUrl
              : t(
                  "Read-only source viewer linked to this architecture diagram.",
                  "Trình xem mã nguồn chỉ đọc gắn liền với sơ đồ kiến trúc này.",
                )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Explorer Sidebar */}
          <aside
            style={{ "--sidebar-w": `${sidebarWidth}px` } as CSSProperties}
            className="flex max-h-56 w-full shrink-0 flex-col border-b border-[#3c3c3c] bg-[#252526] md:max-h-none md:w-[var(--sidebar-w)] md:border-b-0"
          >
            <div className="border-b border-[#3c3c3c] p-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-[#858585]"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("Filter files...", "Lọc tên tệp...")}
                  className="h-8 border-[#3c3c3c] bg-[#1e1e1e] pl-8 text-xs text-[#d4d4d4] placeholder:text-[#6e6e6e] focus-visible:ring-sky-500"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5 font-mono">
              {treeLoading ? (
                <div className="flex items-center gap-2 p-3 text-xs text-[#9d9d9d]">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>{t("Loading files...", "Đang tải danh sách tệp...")}</span>
                </div>
              ) : treeError ? (
                <p className="p-3 text-xs text-rose-400">{treeError}</p>
              ) : treeNodes.length === 0 ? (
                <p className="p-3 text-xs text-[#858585]">
                  {t("No matching files.", "Không tìm thấy tệp phù hợp.")}
                </p>
              ) : (
                renderNodes(treeNodes)
              )}
            </div>
          </aside>

          {/* Draggable vertical splitter */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("Resize file explorer", "Kéo để chỉnh độ rộng cây thư mục")}
            onPointerDown={startSidebarResize}
            className="hidden w-1.5 shrink-0 cursor-col-resize bg-[#2d2d2d] transition-colors hover:bg-sky-500/70 active:bg-sky-500 md:block"
          />

          {/* Code Viewer Pane */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#1e1e1e]">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#3c3c3c] bg-[#2d2d2d] px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-xs text-[#cccccc]">
                  {selectedPath ?? t("Select a file", "Chọn một tệp để xem")}
                </span>
                {fileData?.language && (
                  <Badge
                    variant="outline"
                    className="shrink-0 border-[#4b4b4b] bg-[#1e1e1e] font-mono text-[10px] text-[#9cdcfe]"
                  >
                    {fileData.language}
                  </Badge>
                )}
                {fileData?.redacted && (
                  <Badge
                    variant="outline"
                    className="shrink-0 gap-1 border-amber-500/40 bg-amber-500/15 text-[10px] text-amber-300"
                    title={t(
                      "Sensitive credentials were redacted (BR-06).",
                      "Các thông tin nhạy cảm đã được ẩn tự động (BR-06).",
                    )}
                  >
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    BR-06
                  </Badge>
                )}
                {fileData?.truncated && (
                  <Badge
                    variant="outline"
                    className="shrink-0 border-sky-500/40 bg-sky-500/15 text-[10px] text-sky-300"
                  >
                    {t("Truncated", "Đã rút gọn")}
                  </Badge>
                )}
              </div>
              {fileData && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleCopy}
                  className="h-7 shrink-0 gap-1.5 px-2 text-xs text-[#cccccc] hover:bg-[#3c3c3c] hover:text-white"
                >
                  {copied ? (
                    <>
                      <Check className="size-3.5 text-emerald-400" aria-hidden="true" />
                      {t("Copied", "Đã chép")}
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" />
                      {t("Copy", "Sao chép")}
                    </>
                  )}
                </Button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
              {fileLoading ? (
                <div className="flex items-center gap-2 p-4 text-[#9d9d9d]">
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  <span>{t("Loading file...", "Đang tải nội dung tệp...")}</span>
                </div>
              ) : fileError ? (
                <p className="p-4 text-rose-400">{fileError}</p>
              ) : !fileData ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-xs text-[#858585]">
                  {t(
                    "Choose any file on the left explorer to inspect the source code.",
                    "Chọn một tệp ở cây thư mục bên trái để xem mã nguồn.",
                  )}
                </div>
              ) : (
                <table className="w-full border-collapse">
                  <tbody>
                    {lines.map((line, idx) => (
                      <tr key={idx} className="hover:bg-[#2a2d2e]/60">
                        <td className="w-12 select-none border-r border-[#2d2d2d] px-3 text-right align-top text-[#6e7681]">
                          {idx + 1}
                        </td>
                        <td className="whitespace-pre px-4 text-[#d4d4d4]">
                          {highlightLine(line, fileData.language)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
