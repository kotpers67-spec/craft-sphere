import React from 'react';
import { LucideIcon } from 'lucide-react';

interface MetricCardProps {
  label: string;
  value: string | number;
  subValue?: string;
  icon: LucideIcon;
  percent?: number;
  color?: 'blue' | 'amber' | 'sky' | 'rose' | 'emerald';
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  subValue,
  icon: Icon,
  percent,
  color = 'blue',
}) => {
  const colorMap: Record<string, { bar: string; iconBg: string }> = {
    blue: {
      bar: 'bg-[#3b82f6]',
      iconBg: 'bg-[#3b82f6]/10 text-[#3b82f6] border-[#3b82f6]/25',
    },
    emerald: {
      bar: 'bg-[#10b981]',
      iconBg: 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/25',
    },
    amber: {
      bar: 'bg-[#f59e0b]',
      iconBg: 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/25',
    },
    sky: {
      bar: 'bg-[#3b82f6]',
      iconBg: 'bg-[#3b82f6]/10 text-[#3b82f6] border-[#3b82f6]/25',
    },
    rose: {
      bar: 'bg-[#ef4444]',
      iconBg: 'bg-[#ef4444]/10 text-[#ef4444] border-[#ef4444]/25',
    },
  };

  const scheme = colorMap[color] || colorMap.blue;

  return (
    <div className="swiss-card p-4 flex flex-col justify-between select-none min-w-0">
      <div className="flex items-center justify-between gap-2 mb-2 min-w-0">
        <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] leading-tight">
          {label}
        </p>
        <div className={`p-1.5 rounded-md border ${scheme.iconBg} shrink-0`}>
          <Icon className="w-3.5 h-3.5 stroke-[1.75]" />
        </div>
      </div>

      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 mb-3 min-w-0">
        <span className="text-xl xl:text-2xl font-bold tracking-tight tabular-nums text-[var(--text-primary)] whitespace-nowrap">
          {value}
        </span>
        {subValue && (
          <span className="text-xs text-[var(--text-muted)] tabular-nums whitespace-nowrap">
            {subValue}
          </span>
        )}
      </div>

      {percent !== undefined && (
        <div className="w-full mt-1">
          <div
            style={{ backgroundColor: 'var(--bg-subtle)' }}
            className="h-1.5 w-full rounded-full overflow-hidden"
          >
            <div
              className={`h-full ${scheme.bar} transition-all duration-300 rounded-full`}
              style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
