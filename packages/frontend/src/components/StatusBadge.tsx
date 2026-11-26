import React from 'react';
import type { ServerStatus } from '@craft-sphere/shared';

interface StatusBadgeProps {
  status: ServerStatus;
  size?: 'sm' | 'md' | 'lg';
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, size = 'md' }) => {
  const configs: Record<ServerStatus, { label: string; dot: string; bg: string; text: string }> = {
    online: {
      label: 'Онлайн',
      dot: 'bg-[#10b981]',
      bg: 'bg-[#10b981]/10 border-[#10b981]/30',
      text: 'text-[#10b981]',
    },
    starting: {
      label: 'Запуск…',
      dot: 'bg-[#f59e0b]',
      bg: 'bg-[#f59e0b]/10 border-[#f59e0b]/30',
      text: 'text-[#f59e0b]',
    },
    stopping: {
      label: 'Остановка…',
      dot: 'bg-[#ef4444]',
      bg: 'bg-[#ef4444]/10 border-[#ef4444]/30',
      text: 'text-[#ef4444]',
    },
    offline: {
      label: 'Офлайн',
      dot: 'bg-zinc-500',
      bg: 'bg-[var(--bg-subtle)] border-[var(--border-subtle)]',
      text: 'text-[var(--text-muted)]',
    },
  };

  const config = configs[status] || configs.offline;

  const sizeClasses = {
    sm: 'px-2 py-0.5 text-[11px] gap-1.5',
    md: 'px-2.5 py-1 text-xs font-medium gap-2',
    lg: 'px-3.5 py-1.5 text-xs font-semibold gap-2',
  };

  return (
    <div className={`inline-flex items-center rounded-md border font-mono ${config.bg} ${sizeClasses[size]}`}>
      <span className={`inline-flex rounded-full h-1.5 w-1.5 shrink-0 ${config.dot}`} />
      <span className={config.text}>{config.label}</span>
    </div>
  );
};
