import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Loader2,
  Plug,
  Sparkles,
  X,
} from 'lucide-react';
import { saveRecentProject } from '../services/recents';
import { simClient } from '../services/simClient';
import { useFestivalStore } from '../store/useFestivalStore';
import type { FestivalLayout } from '../types/festival';

const API_KEY_STORAGE = 'tidewatch_gemini_api_key';

function getBackendHttpBase(): string {
  const wsUrl = (import.meta.env.VITE_WS_URL as string | undefined) ?? 'ws://localhost:3001/ws/sim';
  try {
    const u = new URL(wsUrl);
    const proto = u.protocol === 'wss:' ? 'https:' : 'http:';
    return `${proto}//${u.host}`;
  } catch {
    return 'http://localhost:3001';
  }
}

interface McpInfo {
  mcp_http_url: string;
  stdio_command: string;
  env_api_key_configured: boolean;
  default_model: string;
  tools: { name: string; description: string }[];
}

interface PhotoImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported?: (name: string, layout: FestivalLayout) => void;
}

export function PhotoImportModal({ open, onClose, onImported }: PhotoImportModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<'photo' | 'mcp'>('photo');

  const [apiKey, setApiKey] = useState<string>(() => {
    try {
      return localStorage.getItem(API_KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('gemini-3.5-flash-lite');
  const [widthM, setWidthM] = useState(180);
  const [heightM, setHeightM] = useState(120);
  const [schemeName, setSchemeName] = useState('');
  const [notes, setNotes] = useState('');

  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [imageName, setImageName] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);

  const [mcpInfo, setMcpInfo] = useState<McpInfo | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { loadLayout, setProjectName, setPage, setMode, setActiveTool, triggerFitView } =
    useFestivalStore();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSummary(null);
    fetch(`${getBackendHttpBase()}/api/mcp/info`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setMcpInfo(data as McpInfo);
      })
      .catch(() => {
        // backend might be offline
      });
  }, [open]);

  // Allow pasting an image directly from clipboard while modal is open
  useEffect(() => {
    if (!open || tab !== 'photo') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            handleImageFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [open, tab]);

  if (!open) return null;

  const handleImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Please select a PNG, JPEG, or WebP image.');
      return;
    }
    setError(null);
    setImageName(file.name);
    if (!schemeName.trim()) {
      setSchemeName(file.name.replace(/\.[^.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImageDataUrl(String(reader.result));
    };
    reader.readAsDataURL(file);
  };

  const handleApiKeyChange = (val: string) => {
    setApiKey(val);
    try {
      if (val.trim()) localStorage.setItem(API_KEY_STORAGE, val.trim());
      else localStorage.removeItem(API_KEY_STORAGE);
    } catch {
      // ignore storage errors
    }
  };

  const handleGenerate = async () => {
    if (!imageDataUrl) {
      setError('Upload or paste a festival scheme photo first.');
      return;
    }
    if (!apiKey.trim() && !mcpInfo?.env_api_key_configured) {
      setError('Enter your Google Gemini API key (or set GEMINI_API_KEY on the backend).');
      return;
    }

    setLoading(true);
    setError(null);
    setSummary(null);

    try {
      const resp = await fetch(`${getBackendHttpBase()}/api/import-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: imageDataUrl,
          api_key: apiKey.trim() || undefined,
          model,
          width_m: Math.max(40, Math.min(500, Number(widthM) || 180)),
          height_m: Math.max(40, Math.min(500, Number(heightM) || 120)),
          name: schemeName.trim() || undefined,
          notes: notes.trim() || undefined,
          apply: true,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Request failed (${resp.status})`);
      }

      const layout = data.layout as FestivalLayout;
      const finalName = (data.name as string) || schemeName.trim() || 'AI Imported Scheme';
      setSummary((data.summary as string) || 'Scheme generated.');

      setProjectName(finalName);
      loadLayout(layout, true);
      simClient.loadLayout(layout);
      saveRecentProject(finalName, layout);
      setMode('edit');
      setActiveTool('select');
      setPage('workspace');
      triggerFitView();
      onImported?.(finalName, layout);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate scheme from photo.');
    } finally {
      setLoading(false);
    }
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
  };

  const mcpUrl = mcpInfo?.mcp_http_url ?? `${getBackendHttpBase()}/mcp`;
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        tidewatch: {
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  return (
    <div
      onClick={() => !loading && onClose()}
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#252526] border border-[#3c3c3c] rounded-sm shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#333333] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <span className="text-xs font-semibold uppercase tracking-wider text-[#e5e5e5]">
              MCP &amp; Photo-to-Scheme (Gemini Vision)
            </span>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="p-1 text-[#8a8a8a] hover:text-white disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-2 border-b border-[#333333] flex gap-1 bg-[#202022]">
          <button
            onClick={() => setTab('photo')}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition flex items-center gap-1.5 ${
              tab === 'photo'
                ? 'border-sky-400 text-white'
                : 'border-transparent text-[#8a8a8a] hover:text-[#cccccc]'
            }`}
          >
            <ImagePlus className="w-3.5 h-3.5" />
            Photo → Scheme
          </button>
          <button
            onClick={() => setTab('mcp')}
            className={`px-3 py-1.5 text-xs font-medium border-b-2 transition flex items-center gap-1.5 ${
              tab === 'mcp'
                ? 'border-sky-400 text-white'
                : 'border-transparent text-[#8a8a8a] hover:text-[#cccccc]'
            }`}
          >
            <Plug className="w-3.5 h-3.5" />
            MCP Server ({mcpInfo?.tools?.length ?? 14} tools)
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {tab === 'photo' ? (
            <>
              {/* Dropzone */}
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file) handleImageFile(file);
                }}
                onClick={() => fileRef.current?.click()}
                className="border border-dashed border-[#4a4a4e] hover:border-sky-400/70 bg-[#1c1c1e] rounded-sm p-4 cursor-pointer transition text-center"
              >
                {imageDataUrl ? (
                  <div className="space-y-2">
                    <img
                      src={imageDataUrl}
                      alt="Festival scheme preview"
                      className="max-h-48 mx-auto rounded-sm border border-[#333336] object-contain"
                    />
                    <div className="text-[11px] text-[#a0a0a6] font-mono truncate">
                      {imageName || 'Clipboard image'} — click or drop to replace
                    </div>
                  </div>
                ) : (
                  <div className="py-5 space-y-2">
                    <ImagePlus className="w-7 h-7 text-[#77777d] mx-auto" />
                    <div className="text-xs text-[#d4d4d4]">
                      Drop a festival map / blueprint photo here, click to browse, or press{' '}
                      <kbd className="px-1 py-0.5 rounded bg-[#2c2c30] text-[10px] font-mono">
                        Ctrl+V
                      </kbd>
                    </div>
                    <div className="text-[11px] text-[#7a7a80]">
                      Supports PNG, JPG, WebP — hand-drawn sketches or official festival maps
                    </div>
                  </div>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleImageFile(file);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </div>

              {/* Gemini API Key */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#a8a8ae] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    Google Gemini API Key
                  </span>
                  {mcpInfo?.env_api_key_configured ? (
                    <span className="text-[10px] font-mono text-emerald-400">
                      GEMINI_API_KEY detected on backend (optional here)
                    </span>
                  ) : (
                    <span className="text-[10px] text-[#7a7a80]">
                      Stored locally in your browser
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => handleApiKeyChange(e.target.value)}
                    placeholder={
                      mcpInfo?.env_api_key_configured
                        ? 'Using backend GEMINI_API_KEY (or paste override)…'
                        : 'AIzaSy…'
                    }
                    className="w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2.5 py-1.5 pr-9 text-xs font-mono text-white focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#88888e] hover:text-white"
                  >
                    {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Name, Model, Dimensions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <label className="col-span-2 block">
                  <span className="text-[#9e9e9e]">Scheme Name (optional)</span>
                  <input
                    value={schemeName}
                    onChange={(e) => setSchemeName(e.target.value)}
                    placeholder="Auto-detected from map"
                    className="mt-1 w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                </label>
                <label className="block">
                  <span className="text-[#9e9e9e]">Width (m)</span>
                  <input
                    type="number"
                    min={40}
                    max={500}
                    value={widthM}
                    onChange={(e) => setWidthM(Number(e.target.value))}
                    className="mt-1 w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2.5 py-1.5 font-mono text-white"
                  />
                </label>
                <label className="block">
                  <span className="text-[#9e9e9e]">Height (m)</span>
                  <input
                    type="number"
                    min={40}
                    max={500}
                    value={heightM}
                    onChange={(e) => setHeightM(Number(e.target.value))}
                    className="mt-1 w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2.5 py-1.5 font-mono text-white"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="block">
                  <span className="text-[#9e9e9e]">Gemini Model</span>
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="mt-1 w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400"
                  >
                    <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Fast, Recommended)</option>
                    <option value="gemini-3.5-flash">gemini-3.5-flash (Detailed)</option>
                    <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                  </select>
                </label>
                <label className="sm:col-span-2 block">
                  <span className="text-[#9e9e9e]">Extra Hints (optional)</span>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Main stage top-right, beach on east, 2 entrances on west"
                    className="mt-1 w-full bg-[#1a1a1c] border border-[#3e3e42] rounded-sm px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400"
                  />
                </label>
              </div>

              {error && (
                <div className="p-2.5 rounded-sm bg-red-950/60 border border-red-500/50 text-xs text-red-200 select-text">
                  {error}
                </div>
              )}
              {summary && (
                <div className="p-2.5 rounded-sm bg-emerald-950/50 border border-emerald-500/40 text-xs text-emerald-200">
                  {summary}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4 text-xs select-text">
              <p className="text-[#b0b0b6] leading-relaxed">
                Connect any MCP client (Claude Desktop, Cursor, Antigravity) to TIDEWATCH to import
                festival map photos via <code className="text-sky-300">import_scheme_from_image</code>,
                edit stages/fences/roads/guards live, and run headless crowd safety simulations.
              </p>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[#9e9e9e]">
                  <span>Streamable HTTP MCP Endpoint</span>
                  <button
                    onClick={() => copyText('url', mcpUrl)}
                    className="flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
                  >
                    {copiedId === 'url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedId === 'url' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-2.5 rounded-sm bg-[#18181a] border border-[#333336] font-mono text-[11px] text-[#e0e0e0] overflow-x-auto">
                  {mcpUrl}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[#9e9e9e]">
                  <span>Client Config Snippet</span>
                  <button
                    onClick={() => copyText('cfg', mcpConfigSnippet)}
                    className="flex items-center gap-1 text-[11px] text-sky-400 hover:text-sky-300"
                  >
                    {copiedId === 'cfg' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedId === 'cfg' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="p-2.5 rounded-sm bg-[#18181a] border border-[#333336] font-mono text-[11px] text-[#d4d4d8] overflow-x-auto">
                  {mcpConfigSnippet}
                </pre>
              </div>

              {mcpInfo?.tools && mcpInfo.tools.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[#9e9e9e]">Available MCP Tools</div>
                  <div className="max-h-44 overflow-y-auto divide-y divide-[#2d2d30] border border-[#333336] rounded-sm bg-[#1a1a1c]">
                    {mcpInfo.tools.map((t) => (
                      <div key={t.name} className="px-2.5 py-1.5">
                        <div className="font-mono text-[11px] text-sky-300">{t.name}</div>
                        <div className="text-[11px] text-[#9a9aa0]">{t.description}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-[#1e1e1e] border-t border-[#333333] flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={loading}
            className="px-3.5 py-1.5 rounded-sm text-xs text-[#b0b0b0] hover:text-white hover:bg-[#2d2d30] disabled:opacity-40"
          >
            Close
          </button>
          {tab === 'photo' && (
            <button
              onClick={handleGenerate}
              disabled={loading || !imageDataUrl}
              className="px-4 py-1.5 rounded-sm bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:pointer-events-none text-[#0e1116] text-xs font-semibold flex items-center gap-1.5 transition"
            >
              {loading ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Analyzing Photo…
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Scheme
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
