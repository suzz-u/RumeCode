'use client';

import * as React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Button } from '@rumecode/ui';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

interface ToastOptions {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  variant: ToastVariant;
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void;
  dismiss: (id: number) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

let toastSequence = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<ToastItem[]>([]);

  const dismiss = React.useCallback((id: number) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = React.useCallback(
    (options: ToastOptions) => {
      toastSequence += 1;
      const item: ToastItem = {
        ...options,
        id: toastSequence,
        variant: options.variant ?? 'info',
        durationMs: options.durationMs ?? 4500,
      };
      setItems((current) => [...current.slice(-4), item]);
      if (item.durationMs && item.durationMs > 0) {
        window.setTimeout(() => dismiss(item.id), item.durationMs);
      }
    },
    [dismiss],
  );

  const value = React.useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-7 right-3 z-[120] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2">
        <AnimatePresence initial={false}>
          {items.map((item) => {
            const Icon =
              item.variant === 'success'
                ? CheckCircle2
                : item.variant === 'error'
                  ? XCircle
                  : item.variant === 'warning'
                    ? AlertTriangle
                    : Info;
            const iconClass =
              item.variant === 'success'
                ? 'text-success'
                : item.variant === 'error'
                  ? 'text-destructive'
                  : item.variant === 'warning'
                    ? 'text-warning'
                    : 'text-accent';
            return (
              <motion.div
                key={item.id}
                layout
                initial={{ opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 6, scale: 0.98 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                role="status"
                className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-surface p-3 shadow-lg"
              >
                <Icon className={`mt-0.5 size-4 shrink-0 ${iconClass}`} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{item.title}</p>
                  {item.description ? (
                    <p className="mt-0.5 break-words text-xs leading-5 text-muted">
                      {item.description}
                    </p>
                  ) : null}
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-mr-1 -mt-1 shrink-0"
                  onClick={() => dismiss(item.id)}
                  aria-label="Close notification"
                >
                  <X />
                </Button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = React.useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
