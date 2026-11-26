const MIN_DB = -60;

interface LevelMeterProps {
  /** Current RMS level in dBFS. */
  db: number;
  /** Held peak in dBFS (the caller decides the hold time). */
  peakDb: number;
  label: string;
  valueText: string;
  peakText: string;
}

const pct = (db: number) => Math.min(100, Math.max(0, ((db - MIN_DB) / -MIN_DB) * 100));

function zone(db: number): string {
  if (db >= -3) return "bg-danger";
  if (db >= -12) return "bg-warn";
  return "bg-ok";
}

/** Horizontal dBFS meter (-60 to 0) with a peak marker. */
export function LevelMeter({ db, peakDb, label, valueText, peakText }: LevelMeterProps) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-muted">{label}</span>
        <span className="font-mono tabular-nums">{valueText}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={MIN_DB}
        aria-valuemax={0}
        aria-valuenow={Math.max(MIN_DB, Math.round(db))}
        aria-valuetext={valueText}
        className="relative h-6 overflow-hidden rounded-md border border-border bg-surface-2"
      >
        <div
          className={`h-full transition-[width] duration-75 ease-linear ${zone(db)}`}
          style={{ width: `${pct(db)}%` }}
        />
        <div className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: `calc(${pct(peakDb)}% - 1px)` }} />
        {[-48, -36, -24, -12, -6].map((tick) => (
          <div key={tick} className="absolute inset-y-0 w-px bg-bg/60" style={{ left: `${pct(tick)}%` }} />
        ))}
      </div>
      <div className="flex justify-between font-mono text-xs text-muted">
        <span>{MIN_DB}</span>
        <span>{peakText}</span>
        <span>0</span>
      </div>
    </div>
  );
}
