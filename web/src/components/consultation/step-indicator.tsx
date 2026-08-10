import { cn } from "@/lib/utils";

const STEPS = ["Patient", "Department", "Visit Details", "Review"];

export function StepIndicator({ current }: { current: number }) {
  return (
    <div className="mb-8">
      <div className="flex items-center justify-between">
        {STEPS.map((label, i) => {
          const stepNum = i + 1;
          const active = stepNum === current;
          const done = stepNum < current;
          return (
            <div key={label} className="flex flex-1 items-center">
              <div className="flex flex-col items-center gap-1.5">
                <div
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold transition-colors",
                    active && "bg-teal-600 text-white ring-4 ring-teal-100",
                    done && "bg-teal-600 text-white",
                    !active && !done && "bg-slate-100 text-slate-400"
                  )}
                >
                  {done ? "✓" : stepNum}
                </div>
                <span className={cn("text-xs font-medium", active ? "text-teal-700" : "text-slate-400")}>
                  {label}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <div className={cn("mx-2 h-0.5 flex-1", done ? "bg-teal-400" : "bg-slate-200")} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
