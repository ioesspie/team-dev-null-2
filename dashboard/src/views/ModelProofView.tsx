import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  FlaskConical,
  ImagePlus,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { RevealHeader, ScrollStage } from '../components/ScrollStage';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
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
  /** Mean absolute count error, people per image. */
  mae: number;
  /** Mean relative count error, %. */
  relErrPct: number;
}

/** Held-out test scores of the current model (run 2, ml/ Kaggle training metrics.json). */
const TEST_SCORES: TestScore[] = [
  { name: 'DroneCrowd', note: 'Drone footage, sparse–medium', images: 300, mae: 26.2, relErrPct: 17.6 },
  { name: 'ShanghaiTech A', note: 'Dense crowds, ground & elevated', images: 182, mae: 77.9, relErrPct: 18.0 },
  { name: 'JHU-Crowd++', note: 'Mixed, up to 25k heads', images: 1600, mae: 73.7, relErrPct: 22.8 },
];

type ViewMode = 'overlay' | 'black';
type ScaleChoice = 'auto' | 0.25 | 0.5 | 0.75 | 1 | 1.5;
const SCALE_CHOICES: ScaleChoice[] = ['auto', 0.25, 0.5, 0.75, 1, 1.5];
const SAMPLE_URL = '/samples/beach.jpg';
/** Longest side of the rendered output image (display only; the model input is separate). */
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

/** Photo with the heatmap on top, or the heatmap alone on black, at display resolution. */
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
      // The density grid covers ceil(w/8)*8 input px; map it so cells line up with the photo.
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
      className="w-full h-[260px] sm:h-[340px] object-contain rounded-lg border border-white/[0.08] bg-[#0C0C0E]"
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

  // Warm the model up in the background so the first photo is quick.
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
      // Let the spinner paint before the (blocking) WASM run starts.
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

  // Paste a photo from the clipboard (Ctrl+V) anywhere on the page.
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

  const chartData = TEST_SCORES.map((t) => ({ name: t.name, error: t.relErrPct, mae: t.mae }));

  return (
    <div className="bg-transparent">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
        {/* Editorial Header */}
        <RevealHeader className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400 mb-1.5">
              <FlaskConical className="w-3.5 h-3.5" />
              <span>Crowd Counting & Density Estimation</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Model Proof — Live Photo to Heatmap
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-2xl">
              Drop in any drone or pillar-camera photo of a crowd. Tidewatch returns a density heatmap
              and an estimated head count in seconds.
            </p>
          </div>
        </RevealHeader>

        <ScrollStage accent="cyan">
          <div className="space-y-6">

        {/* Side-by-side: Input photo vs Model output */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">Live Crowd Photo</div>
                <div className="text-[10px] font-mono text-zinc-500 mt-0.5 truncate">
                  {photo
                    ? `${photo.name} · ${photo.img.naturalWidth}×${photo.img.naturalHeight} px`
                    : 'Drag & drop, browse, or paste (Ctrl+V)'}
                </div>
              </div>
              <span className="px-2 py-0.5 rounded bg-[#0C0C0E] border border-white/[0.08] text-[10px] font-mono text-zinc-400 shrink-0">
                INPUT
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
              className={`relative w-full h-[260px] sm:h-[340px] rounded-lg border cursor-pointer overflow-hidden transition-colors flex items-center justify-center ${
                dragOver
                  ? 'border-cyan-400/70 bg-cyan-500/10'
                  : photo
                    ? 'border-white/[0.08] bg-[#0C0C0E]'
                    : 'border-dashed border-white/[0.16] bg-[#0C0C0E] hover:border-cyan-500/50'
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
                <div className="text-center space-y-2 px-6">
                  <ImagePlus className="w-8 h-8 text-zinc-500 mx-auto" />
                  <div className="text-xs text-zinc-300">Drop a crowd photo here</div>
                  <div className="text-[10px] font-mono text-zinc-500">
                    JPG · PNG · WEBP — top-down or oblique drone shots work best
                  </div>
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="px-3 py-1.5 rounded-md bg-white text-[#09090B] text-[11px] font-semibold flex items-center gap-1.5 hover:bg-zinc-200 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {photo ? 'Change photo' : 'Upload photo'}
              </button>
              <button
                type="button"
                onClick={() => void openUrl(SAMPLE_URL, 'beach.jpg (sample)')}
                className="px-3 py-1.5 rounded-md bg-[#0C0C0E] border border-white/[0.08] text-[11px] font-mono text-zinc-300 hover:text-white hover:border-white/[0.22] transition-colors cursor-pointer"
              >
                Try sample
              </button>
              <div className="ml-auto flex items-center gap-1.5">
                <span className="text-[10px] font-mono uppercase text-zinc-500">Scale</span>
                <div className="flex items-center p-0.5 rounded-md bg-[#0C0C0E] border border-white/[0.08]">
                  {SCALE_CHOICES.map((c) => (
                    <button
                      key={String(c)}
                      type="button"
                      onClick={() => changeScale(c)}
                      title={
                        c === 'auto'
                          ? 'Recommended size'
                          : `Resize photo to ${c}× before counting`
                      }
                      className={`px-2 py-1 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                        c === scaleChoice
                          ? 'bg-white text-[#09090B] font-semibold'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      {c === 'auto' ? 'Auto' : `${c}×`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white">
                  {mode === 'overlay' ? 'Predicted Density Overlay' : 'Predicted Density Heatmap'}
                </div>
                <div className="text-[10px] font-mono text-zinc-500 mt-0.5">
                  Black = empty, yellow = densest spot in this photo
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={mode === 'black'}
                onClick={() => setMode(mode === 'black' ? 'overlay' : 'black')}
                title="Switch between the heatmap over the photo and the heatmap on black"
                className="flex items-center gap-2 px-2 py-1 rounded-md bg-[#0C0C0E] border border-white/[0.08] hover:border-white/[0.22] transition-colors cursor-pointer shrink-0"
              >
                <span className="text-[10px] font-mono uppercase text-zinc-400">Black background</span>
                <span
                  className={`relative inline-block w-7 h-4 rounded-full transition-colors ${
                    mode === 'black' ? 'bg-cyan-500' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white transition-transform ${
                      mode === 'black' ? 'translate-x-3' : ''
                    }`}
                  />
                </span>
              </button>
            </div>

            <div className="relative">
              {photo && result ? (
                <ResultCanvas photo={photo} result={result} mode={mode} />
              ) : (
                <div className="w-full h-[260px] sm:h-[340px] rounded-lg border border-white/[0.08] bg-[#0C0C0E] flex items-center justify-center">
                  {!busy && status !== 'error' && (
                    <div className="text-center space-y-2 px-6">
                      <Cpu className="w-7 h-7 text-zinc-600 mx-auto" />
                      <div className="text-xs text-zinc-500">
                        The heatmap and head count appear here
                      </div>
                    </div>
                  )}
                </div>
              )}

              {count !== null && !busy && (
                <div className="absolute top-2.5 left-2.5 px-2.5 py-1.5 rounded-md bg-black/75 border border-white/[0.14] backdrop-blur-sm">
                  <div className="text-[9px] font-mono uppercase tracking-wider text-zinc-400">
                    Estimated people
                  </div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-cyan-300 leading-tight">
                    {count.toLocaleString()}
                  </div>
                </div>
              )}

              {busy && (
                <div className="absolute inset-0 rounded-lg bg-black/60 flex flex-col items-center justify-center gap-2">
                  <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
                  <div className="text-[11px] font-mono text-zinc-300">
                    {status === 'loading-model' ? 'Warming up…' : 'Counting heads…'}
                  </div>
                </div>
              )}

              {status === 'error' && error && (
                <div className="absolute inset-0 rounded-lg bg-red-950/70 border border-red-500/40 flex flex-col items-center justify-center gap-3 p-6 text-center">
                  <div className="text-xs text-red-100 max-w-sm">{error}</div>
                  {photo && (
                    <button
                      type="button"
                      onClick={() => void run(photo, scaleChoice)}
                      className="px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-mono text-white flex items-center gap-1.5 cursor-pointer"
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

        {/* Live Result KPI Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08]">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Estimated Count</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-cyan-300 mt-1">
              {count !== null ? count.toLocaleString() : '—'}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">Integral of density map</div>
          </div>

          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08]">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Densest Cell</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-white mt-1">
              {result ? result.peak.toFixed(2) : '—'}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">Peak local density</div>
          </div>

          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08]">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Analysed At</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-white mt-1">
              {result ? `${result.inputW}×${result.inputH}` : '—'}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">
              {result ? `Scale ${result.scale.toFixed(2)}× of original` : 'Analysed resolution'}
            </div>
          </div>

          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08]">
            <div className="text-[10px] font-mono uppercase text-zinc-500">Inference Time</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-emerald-400 mt-1">
              {result ? `${(result.ms / 1000).toFixed(2)} s` : '—'}
            </div>
            <div className="text-[10px] text-zinc-500 mt-0.5">Photo to heatmap</div>
          </div>
        </div>

        {/* Held-out test accuracy */}
        <div className="grid gap-4">
          <div className="p-4 rounded-xl bg-[#141416] border border-white/[0.08]">
            <div className="flex items-center justify-between mb-3">
              <div className="text-xs font-semibold text-white">
                Count Error on Held-out Test Images (lower is better)
              </div>
              <span className="text-[10px] font-mono text-zinc-500">
                {TEST_SCORES.reduce((n, t) => n + t.images, 0).toLocaleString()} TEST IMAGES
              </span>
            </div>
            <div className="h-[210px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#A1A1AA', fontSize: 11 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickLine={false}
                  />
                  <YAxis
                    unit="%"
                    tick={{ fill: '#71717A', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                    formatter={(v: number, _n, item) => [
                      `${v.toFixed(1)}%  (±${(item.payload as { mae: number }).mae.toFixed(0)} people / image)`,
                      'Mean count error',
                    ]}
                    contentStyle={{
                      backgroundColor: '#141416',
                      border: '1px solid rgba(255,255,255,0.14)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11, fontFamily: 'JetBrains Mono' }} />
                  <Bar dataKey="error" name="Mean count error (%)" fill="#06B6D4" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {TEST_SCORES.map((t) => (
                <div key={t.name} className="text-[10px] font-mono text-zinc-500 leading-snug">
                  <span className="text-zinc-300">{t.name}</span> · {t.images} imgs
                  <br />
                  {t.note}
                </div>
              ))}
            </div>
          </div>

        </div>
          </div>
        </ScrollStage>
      </div>
    </div>
  );
}
