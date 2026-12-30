import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertCircle, Info } from 'lucide-react';
import { subscribeNotify, type NotifyEvent } from '../../utils/notify';

const DEFAULT_DURATION = 4000;

const KIND_STYLE: Record<NonNullable<NotifyEvent['kind']>, { icon: React.ElementType; cls: string }> = {
    info: { icon: Info, cls: 'text-blue-500' },
    success: { icon: CheckCircle2, cls: 'text-emerald-500' },
    warning: { icon: AlertTriangle, cls: 'text-amber-500' },
    error: { icon: AlertCircle, cls: 'text-red-500' },
};

/** Renders toasts raised through `notify()`. Mount once near the app root. */
export const ToastViewport: React.FC = () => {
    const [toasts, setToasts] = useState<NotifyEvent[]>([]);
    const [expanded, setExpanded] = useState<Record<number, boolean>>({});

    const dismiss = (id: number) => setToasts(prev => prev.filter(t => t.id !== id));

    useEffect(() => subscribeNotify(event => {
        setToasts(prev => [...prev.slice(-3), event]);
        const duration = event.duration ?? DEFAULT_DURATION;
        if (duration > 0) setTimeout(() => dismiss(event.id), duration);
    }), []);

    if (toasts.length === 0) return null;

    return (
        <div className="fixed top-[4.5rem] right-4 sm:right-6 z-[60] flex flex-col gap-2 w-[min(22rem,calc(100vw-2rem))]" role="status" aria-live="polite">
            {toasts.map(t => {
                const { icon: Icon, cls } = KIND_STYLE[t.kind ?? 'info'];
                const hasDetails = (t.details?.length ?? 0) > 0;
                return (
                    <div key={t.id} className="animate-fade-in-down rounded-xl shadow-pop border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2.5 text-sm">
                        <div className="flex items-start gap-2">
                            <Icon size={16} className={`${cls} mt-0.5 shrink-0`} />
                            <div className="flex-1 min-w-0 text-gray-800 dark:text-gray-100">
                                <div>{t.message}</div>
                                {hasDetails && (
                                    <button
                                        onClick={() => setExpanded(prev => ({ ...prev, [t.id]: !prev[t.id] }))}
                                        className="text-xs text-gray-500 dark:text-gray-400 underline mt-0.5"
                                    >
                                        {expanded[t.id] ? '收合' : `詳細 (${t.details!.length})`}
                                    </button>
                                )}
                                {hasDetails && expanded[t.id] && (
                                    <ul className="mt-1 text-xs text-gray-500 dark:text-gray-400 space-y-0.5 max-h-32 overflow-y-auto">
                                        {t.details!.map((d, i) => <li key={i}>{d}</li>)}
                                    </ul>
                                )}
                            </div>
                            {t.action && (
                                <button
                                    onClick={() => { t.action!.onClick(); dismiss(t.id); }}
                                    className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0 mt-0.5"
                                >
                                    {t.action.label}
                                </button>
                            )}
                            <button onClick={() => { t.onClose?.(); dismiss(t.id); }} className="text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 shrink-0" aria-label="關閉">
                                <X size={14} />
                            </button>
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
