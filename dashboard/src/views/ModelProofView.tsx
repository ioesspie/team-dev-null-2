import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Flame,
  ImagePlus,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  autoScale,
  densityVmax,
  heatmapBlackCanvas,
  heatmapOverlayCanvas,
  loadModel,
  predictDensity,
  type DensityResult,
} from '../ml/densityModel';

interface TestScore {
  name: string;
  note: string;
  images: number;
  mae: number;
  relErrPct: number;
}

const TEST_SCORES: TestScore[] = [
  { name: 'DroneCrowd', note: 'Aerial drone, sparse–medium', images: 300, mae: 26.2, relErrPct: 17.6 },
  { name: 'ShanghaiTech A', note: 'Dense crowds, elevated', images: 182, mae: 77.9, relErrPct: 18.0 },
  { name: 'JHU-Crowd++', note: 'Mixed, up to 25k heads', images: 1600, mae: 73.7, relErrPct: 22.8 },
];

type ViewMode = 'overlay' | 'black';
type ScaleChoice = 'auto' | 0.5 | 1 | 1.5;
const SCALE_CHOICES: ScaleChoice[] = ['auto', 0.5, 1, 1.5];
const SAMPLE_URL = '/samples/beach.jpg';
const DISPLAY_MAX = 1280;

interface LoadedPhoto {
  name: string;
  url: string;
  img: HTMLImageElement;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not read that image. Try a JPG or PNG.'));
    img.src = url;
  });
}

function ResultCanvas({
  photo,
  result,
  mode,
}: {
  photo: LoadedPhoto;
  result: DensityResult;
  mode: ViewMode;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { img } = photo;
    const k = Math.min(1, DISPLAY_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.round(img.naturalWidth * k);
    const H = Math.round(img.naturalHeight * k);
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const vmax = densityVmax(result.density);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (mode === 'overlay') {
      ctx.drawImage(img, 0, 0, W, H);
      const hm = heatmapOverlayCanvas(result, vmax);
      const gw = (result.gridW * 8 * W) / result.inputW;
      const gh = (result.gridH * 8 * H) / result.inputH;
      ctx.drawImage(hm, 0, 0, gw, gh);
    } else {
      ctx.drawImage(heatmapBlackCanvas(result, vmax, W, H), 0, 0);
    }
  }, [photo, result, mode]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-[280px] sm:h-[360px] object-contain rounded-xl bg-[#09090B]"
    />
  );
}

export function ModelProofView() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<LoadedPhoto | null>(null);
  const [result, setResult] = useState<DensityResult | null>(null);
  const [mode, setMode] = useState<ViewMode>('overlay');
  const [scaleChoice, setScaleChoice] = useState<ScaleChoice>('auto');
  const [status, setStatus] = useState<'idle' | 'loading-model' | 'running' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const runId = useRef(0);

  // Pre-warm ONNX runtime quietly in background
  useEffect(() => {
    loadModel().catch(() => undefined);
  }, []);

  const run = useCallback(async (p: LoadedPhoto, choice: ScaleChoice) => {
    const id = ++runId.current;
    setError(null);
    setStatus('loading-model');
    try {
      await loadModel();
      if (id !== runId.current) return;
      setStatus('running');
      await new Promise((r) => setTimeout(r, 30));
      const s =
        choice === 'auto' ? autoScale(p.img.naturalWidth, p.img.naturalHeight) : choice;
      const r = await predictDensity(p.img, s);
      if (id !== runId.current) return;
      setResult(r);
      setStatus('idle');
    } catch (e) {
      if (id !== runId.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setStatus('error');
    }
  }, []);

  const openUrl = useCallback(
    async (url: string, name: string) => {
      try {
        const img = await loadImage(url);
        const p = { name, url, img };
        setPhoto((old) => {
          if (old && old.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
          return p;
        });
        setResult(null);
        void run(p, scaleChoice);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setStatus('error');
      }
    },
    [run, scaleChoice],
  );

  const openFile = useCallback(
    (file: File | undefined | null) => {
      if (!file || !file.type.startsWith('image/')) return;
      void openUrl(URL.createObjectURL(file), file.name);
    },
    [openUrl],
  );

  // Clipboard Ctrl+V paste support
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'));
      if (item) openFile(item.getAsFile());
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [openFile]);

  const changeScale = (choice: ScaleChoice) => {
    setScaleChoice(choice);
    if (photo) void run(photo, choice);
  };

  const busy = status === 'loading-model' || status === 'running';
  const count = result ? Math.round(result.count) : null;

  return (
    <div className="bg-[#09090B] flex flex-col">
      {/* Slim Workspace Control Strip */}
      <div className="shrink-0 bg-[#121216] border-b border-white/[0.07] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-[#09090B] text-[11px] font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{photo ? 'Change Photo' : 'Upload Photo'}</span>
          </button>

          <button
            type="button"
            onClick={() => void openUrl(SAMPLE_URL, 'beach-festival-sample.jpg')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/35 text-[11px] font-medium text-violet-200 transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            <span>Run Beach Sample</span>
          </button>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Clean Overlay / Thermal mode pill */}
          <div className="flex items-center p-0.5 rounded-full bg-[#09090B] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setMode('overlay')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-medium transition-all cursor-pointer ${
                mode === 'overlay' ? 'bg-white text-[#09090B]' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Eye className="w-3 h-3" />
              Overlay
            </button>
            <button
              type="button"
              onClick={() => setMode('black')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-medium transition-all cursor-pointer ${
                mode === 'black' ? 'bg-white text-[#09090B]' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Flame className="w-3 h-3" />
              Thermal
            </button>
          </div>

          {/* Compact Scale Pill */}
          <div className="hidden sm:flex items-center gap-1.5">
            <span className="text-[10px] font-mono uppercase text-zinc-500">Scale</span>
            <div className="flex items-center p-0.5 rounded-full bg-[#09090B] border border-white/[0.08]">
              {SCALE_CHOICES.map((c) => (
                <button
                  key={String(c)}
                  type="button"
                  onClick={() => changeScale(c)}
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono transition-colors cursor-pointer ${
                    c === scaleChoice
                      ? 'bg-violet-500/25 text-violet-200 font-semibold'
                      : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {c === 'auto' ? 'Auto' : `${c}×`}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Main Vision Workspace */}
      <div className="p-5 sm:p-6 space-y-5">
        <div className="grid md:grid-cols-2 gap-4">
          {/* Input Photo Dropzone */}
          <div className="rounded-xl bg-[#121216] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-200">Aerial / Camera Input</span>
              <span className="font-mono text-[10px] text-zinc-500 truncate max-w-[60%]">
                {photo
                  ? `${photo.img.naturalWidth}×${photo.img.naturalHeight} px`
                  : 'Drop, browse, or Ctrl+V'}
              </span>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => fileRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                openFile(e.dataTransfer.files?.[0]);
              }}
              className={`relative w-full h-[280px] sm:h-[360px] rounded-xl border cursor-pointer overflow-hidden transition-all flex items-center justify-center ${
                dragOver
                  ? 'border-violet-400/70 bg-violet-500/10'
                  : photo
                    ? 'border-white/[0.06] bg-[#09090B]'
                    : 'border-dashed border-white/[0.14] bg-[#09090B] hover:border-violet-400/50'
              }`}
            >
              {photo ? (
                <img
                  src={photo.url}
                  alt="Uploaded crowd"
                  className="w-full h-full object-contain"
                  draggable={false}
                />
              ) : (
                <div className="text-center space-y-3 px-6">
                  <div className="w-11 h-11 mx-auto rounded-2xl bg-violet-500/10 border border-violet-500/25 flex items-center justify-center text-violet-300">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-xs font-medium text-zinc-200">
                      Drop any crowd photo here
                    </div>
                    <div className="text-[10.5px] text-zinc-500 mt-1">
                      Drone or elevated pillar shots work best
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void openUrl(SAMPLE_URL, 'beach-festival-sample.jpg');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/40 text-[11px] font-medium text-violet-100 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Try Beach Festival Sample
                  </button>
                </div>
              )}

              {/* Animated optical scanline sweeping across the input while model counts */}
              {busy && photo && (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  <div className="tw-scan-laser absolute inset-x-0 h-[3px] bg-gradient-to-r from-transparent via-violet-400 to-cyan-300 shadow-[0_0_24px_rgba(167,139,250,0.95)]" />
                </div>
              )}
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                openFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          {/* Model Heatmap Output */}
          <div className="rounded-xl bg-[#121216] border border-white/[0.07] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-zinc-200">Neural Density Heatmap</span>
              <span className="font-mono text-[10px] text-zinc-500">
                Inferno scale · dark → yellow peak
              </span>
            </div>

            <div className="relative rounded-xl border border-white/[0.06] bg-[#09090B] overflow-hidden">
              {photo && result ? (
                <ResultCanvas photo={photo} result={result} mode={mode} />
              ) : (
                <div className="w-full h-[280px] sm:h-[360px] flex items-center justify-center">
                  {!busy && status !== 'error' && (
                    <div className="text-center space-y-2 px-6">
                      <div className="w-10 h-10 mx-auto rounded-full border border-white/[0.08] bg-white/[0.02] flex items-center justify-center text-zinc-600">
                        <Flame className="w-4 h-4" />
                      </div>
                      <div className="text-xs text-zinc-500">
                        Heatmap & head count appear here
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Floating Live Head Count Pill */}
              {count !== null && !busy && (
                <div className="absolute top-3 left-3 px-3 py-1.5 rounded-xl bg-[#09090B]/85 border border-violet-400/35 backdrop-blur-md shadow-xl">
                  <div className="text-[9px] font-mono uppercase tracking-wider text-violet-300">
                    Estimated Crowd
                  </div>
                  <div className="text-xl font-mono font-semibold tabular-nums text-white leading-tight">
                    {count.toLocaleString()}{' '}
                    <span className="text-[11px] font-normal text-zinc-400">people</span>
                  </div>
                </div>
              )}

              {/* Busy Scanning Overlay */}
              {busy && (
                <div className="absolute inset-0 bg-[#09090B]/75 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2.5 overflow-hidden">
                  <div className="tw-scan-laser absolute inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-cyan-400 to-violet-400 shadow-[0_0_22px_rgba(34,211,238,0.9)]" />
                  <Loader2 className="w-6 h-6 text-violet-400 animate-spin" />
                  <div className="text-[11px] font-mono text-zinc-200">
                    {status === 'loading-model' ? 'Warming up ONNX model…' : 'Estimating density map…'}
                  </div>
                </div>
              )}

              {/* Error Overlay */}
              {status === 'error' && error && (
                <div className="absolute inset-0 bg-red-950/75 border border-red-500/40 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="text-xs text-red-100 max-w-sm">{error}</div>
                  {photo && (
                    <button
                      type="button"
                      onClick={() => void run(photo, scaleChoice)}
                      className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Row: Live Run Metrics + Clean Held-Out Validation Strip */}
        <div className="grid lg:grid-cols-12 gap-4 items-stretch">
          {/* Live Run Readout (3 crisp numbers) */}
          <div className="lg:col-span-5 grid grid-cols-3 gap-2.5">
            <div className="p-3.5 rounded-xl bg-[#121216] border border-white/[0.07] flex flex-col justify-between">
              <span className="text-[9.5px] font-mono uppercase text-zinc-500">Head Count</span>
              <div className="text-lg sm:text-xl font-mono font-semibold tabular-nums text-violet-300 mt-1.5">
                {count !== null ? count.toLocaleString() : '—'}
              </div>
              <span className="text-[10px] text-zinc-500 mt-0.5">Density integral</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#121216] border border-white/[0.07] flex flex-col justify-between">
              <span className="text-[9.5px] font-mono uppercase text-zinc-500">Peak Cell</span>
              <div className="text-lg sm:text-xl font-mono font-semibold tabular-nums text-white mt-1.5">
                {result ? result.peak.toFixed(2) : '—'}
              </div>
              <span className="text-[10px] text-zinc-500 mt-0.5">Local hotspot</span>
            </div>

            <div className="p-3.5 rounded-xl bg-[#121216] border border-white/[0.07] flex flex-col justify-between">
              <span className="text-[9.5px] font-mono uppercase text-zinc-500">Latency</span>
              <div className="text-lg sm:text-xl font-mono font-semibold tabular-nums text-emerald-400 mt-1.5">
                {result ? `${(result.ms / 1000).toFixed(2)}s` : '—'}
              </div>
              <span className="text-[10px] text-zinc-500 mt-0.5">In-browser WASM</span>
            </div>
          </div>

          {/* Held-out Benchmark Accuracy Strip (2,082 test images) */}
          <div className="lg:col-span-7 p-3.5 rounded-xl bg-[#121216] border border-white/[0.07] flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Validated on 2,082 Held-Out Aerial & Crowd Benchmark Images</span>
              </div>
              <span className="text-[10px] font-mono text-zinc-500">Mean Relative Error</span>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              {TEST_SCORES.map((t) => {
                const accuracy = Math.max(0, 100 - t.relErrPct);
                return (
                  <div key={t.name} className="space-y-1.5">
                    <div className="flex items-baseline justify-between text-[11px]">
                      <span className="font-medium text-zinc-200">{t.name}</span>
                      <span className="font-mono text-cyan-300 tabular-nums">
                        ±{t.relErrPct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-400 to-cyan-400"
                        style={{ width: `${accuracy}%` }}
                      />
                    </div>
                    <div className="text-[9.5px] font-mono text-zinc-500 truncate">
                      {t.images} imgs · MAE {t.mae}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
