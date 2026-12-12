import { useEffect, useRef } from 'react';
import { Minus, Plus } from 'lucide-react';

interface HoldButtonProps {
  onStep: () => void;
  className: string;
  title: string;
  children: React.ReactNode;
}

/**
 * Fires once immediately on pointer down, then rapidly repeats while held.
 * Uses a ref for `onStep` so repeated ticks always read the latest state value.
 */
function HoldButton({ onStep, className, title, children }: HoldButtonProps) {
  const stepRef = useRef(onStep);
  stepRef.current = onStep;

  const delayTimerRef = useRef<number | null>(null);
  const repeatTimerRef = useRef<number | null>(null);

  const stop = () => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  };

  useEffect(() => stop, []);

  const start = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stop();
    stepRef.current();

    let ticks = 0;
    delayTimerRef.current = window.setTimeout(() => {
      repeatTimerRef.current = window.setInterval(() => {
        ticks += 1;
        stepRef.current();
        // Second gear acceleration after holding ~0.7s
        if (ticks === 12 && repeatTimerRef.current !== null) {
          window.clearInterval(repeatTimerRef.current);
          repeatTimerRef.current = window.setInterval(() => {
            stepRef.current();
          }, 28);
        }
      }, 60);
    }, 280);
  };

  return (
    <button
      type="button"
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      className={className}
      title={title}
    >
      {children}
    </button>
  );
}

interface CadStepperProps {
  label?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
}

export function CadStepper({
  label,
  value,
  min = -9999,
  max = 9999,
  step = 1,
  unit,
  onChange,
}: CadStepperProps) {
  const clamp = (n: number) => {
    const rounded = Math.round(n * 100) / 100;
    return Math.max(min, Math.min(max, rounded));
  };

  return (
    <div className="block text-xs">
      {label && <div className="text-[#9e9e9e] mb-1 text-[11px]">{label}</div>}
      <div className="flex items-stretch rounded-sm border border-[#3e3e40] bg-[#1e1e1e] overflow-hidden">
        <HoldButton
          onStep={() => onChange(clamp(value - step))}
          className="px-2 bg-[#2a2a2d] hover:bg-[#38383c] active:bg-[#48484d] text-[#cccccc] hover:text-white border-r border-[#3e3e40] flex items-center justify-center transition"
          title="Decrease (hold to repeat)"
        >
          <Minus className="w-3 h-3" />
        </HoldButton>
        <div className="flex-1 flex items-center justify-center px-1.5 min-w-0">
          <input
            type="number"
            value={value}
            step={step}
            onChange={(e) => {
              const parsed = Number(e.target.value);
              if (Number.isFinite(parsed)) onChange(clamp(parsed));
            }}
            className="w-full bg-transparent text-center font-mono text-[11px] text-white focus:outline-none py-1"
          />
          {unit && <span className="text-[10px] font-mono text-[#7a7a7e] pr-0.5">{unit}</span>}
        </div>
        <HoldButton
          onStep={() => onChange(clamp(value + step))}
          className="px-2 bg-[#2a2a2d] hover:bg-[#38383c] active:bg-[#48484d] text-[#cccccc] hover:text-white border-l border-[#3e3e40] flex items-center justify-center transition"
          title="Increase (hold to repeat)"
        >
          <Plus className="w-3 h-3" />
        </HoldButton>
      </div>
    </div>
  );
}

interface CadSliderProps {
  label: string;
  displayValue: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
}

export function CadSlider({
  label,
  displayValue,
  value,
  min,
  max,
  step,
  onChange,
}: CadSliderProps) {
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n * 1000) / 1000));

  return (
    <div className="block text-xs space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#9e9e9e]">{label}</span>
        <span className="font-mono text-[#e5e5e5]">{displayValue}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <HoldButton
          onStep={() => onChange(clamp(value - step))}
          className="w-5 h-5 shrink-0 rounded-sm bg-[#2a2a2d] hover:bg-[#3a3a3e] active:bg-[#48484d] border border-[#3e3e40] text-[#cccccc] hover:text-white flex items-center justify-center transition"
          title="Decrease (hold to repeat)"
        >
          <Minus className="w-2.5 h-2.5" />
        </HoldButton>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="flex-1"
        />
        <HoldButton
          onStep={() => onChange(clamp(value + step))}
          className="w-5 h-5 shrink-0 rounded-sm bg-[#2a2a2d] hover:bg-[#3a3a3e] active:bg-[#48484d] border border-[#3e3e40] text-[#cccccc] hover:text-white flex items-center justify-center transition"
          title="Increase (hold to repeat)"
        >
          <Plus className="w-2.5 h-2.5" />
        </HoldButton>
      </div>
    </div>
  );
}
