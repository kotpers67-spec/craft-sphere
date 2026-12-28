import React, { createContext, useContext, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

interface ToastContextValue {
  showToast: (type: ToastType, title: string, message?: string, duration?: number) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const useToast = (): ToastContextValue => {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (type: ToastType, title: string, message?: string, duration = 4000) => {
      const id = Math.random().toString(36).substring(2, 9);
      const newToast: ToastItem = { id, type, title, message, duration };

      setToasts((prev) => [...prev.slice(-4), newToast]);

      if (duration > 0) {
        setTimeout(() => {
          removeToast(id);
        }, duration);
      }
    },
    [removeToast]
  );

  const success = useCallback((title: string, msg?: string) => showToast('success', title, msg), [showToast]);
  const error = useCallback((title: string, msg?: string) => showToast('error', title, msg, 5000), [showToast]);
  const warning = useCallback((title: string, msg?: string) => showToast('warning', title, msg), [showToast]);
  const info = useCallback((title: string, msg?: string) => showToast('info', title, msg), [showToast]);

  return (
    <ToastContext.Provider value={{ showToast, success, error, warning, info }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none"
      >
        <AnimatePresence mode="popLayout">
          {toasts.map((toast) => (
            <ToastCard key={toast.id} item={toast} onClose={() => removeToast(toast.id)} />
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

const toastConfig: Record<
  ToastType,
  { icon: typeof CheckCircle2; border: string; iconColor: string }
> = {
  success: {
    icon: CheckCircle2,
    border: 'border-emerald-500/40',
    iconColor: 'text-emerald-500',
  },
  error: {
    icon: XCircle,
    border: 'border-rose-500/40',
    iconColor: 'text-rose-500',
  },
  warning: {
    icon: AlertTriangle,
    border: 'border-amber-500/40',
    iconColor: 'text-amber-500',
  },
  info: {
    icon: Info,
    border: 'border-blue-500/40',
    iconColor: 'text-blue-500',
  },
};

const ToastCard: React.FC<{ item: ToastItem; onClose: () => void }> = ({ item, onClose }) => {
  const cfg = toastConfig[item.type];
  const Icon = cfg.icon;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.15 } }}
      transition={{ type: 'spring', damping: 25, stiffness: 350 }}
      style={{
        backgroundColor: 'var(--bg-card)',
        color: 'var(--text-primary)',
      }}
      className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border ${cfg.border} backdrop-blur-md shadow-xl shadow-black/25 min-w-0`}
    >
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${cfg.iconColor}`} />
      <div className="flex-1 min-w-0">
        <h4 className="text-xs font-semibold text-[var(--text-primary)] truncate">{item.title}</h4>
        {item.message && (
          <p className="text-[11px] text-[var(--text-secondary)] mt-0.5 line-clamp-2 leading-relaxed break-words">
            {item.message}
          </p>
        )}
      </div>
      <button
        onClick={onClose}
        className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors shrink-0"
        title="Закрыть"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </motion.div>
  );
};
