import { Minus, Plus } from 'lucide-react';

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
        <button
          type="button"
          onClick={() => onChange(clamp(value - step))}
          className="px-2 bg-[#2a2a2d] hover:bg-[#38383c] text-[#cccccc] hover:text-white border-r border-[#3e3e40] flex items-center justify-center transition"
          title="Decrease"
        >
          <Minus className="w-3 h-3" />
        </button>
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
        <button
          type="button"
          onClick={() => onChange(clamp(value + step))}
          className="px-2 bg-[#2a2a2d] hover:bg-[#38383c] text-[#cccccc] hover:text-white border-l border-[#3e3e40] flex items-center justify-center transition"
          title="Increase"
        >
          <Plus className="w-3 h-3" />
        </button>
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
        <button
          type="button"
          onClick={() => onChange(clamp(value - step))}
          className="w-5 h-5 shrink-0 rounded-sm bg-[#2a2a2d] hover:bg-[#3a3a3e] border border-[#3e3e40] text-[#cccccc] hover:text-white flex items-center justify-center transition"
          title="Decrease"
        >
          <Minus className="w-2.5 h-2.5" />
        </button>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="flex-1"
        />
        <button
          type="button"
          onClick={() => onChange(clamp(value + step))}
          className="w-5 h-5 shrink-0 rounded-sm bg-[#2a2a2d] hover:bg-[#3a3a3e] border border-[#3e3e40] text-[#cccccc] hover:text-white flex items-center justify-center transition"
          title="Increase"
        >
          <Plus className="w-2.5 h-2.5" />
        </button>
      </div>
    </div>
  );
}
