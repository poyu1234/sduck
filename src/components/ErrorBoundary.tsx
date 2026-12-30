import { Component, type ErrorInfo, type ReactNode } from 'react';
import { persistClear } from '../services/persistCache';
import { backupFromSnapshot, readBackupFromStorage, REBUILDABLE_KEYS } from '../utils/backup'
import { downloadJSON } from '../utils/download';
import { fetchSnapshot } from '../services/dataStore';
import { localISODate } from '../utils/format';

interface Props {
    children: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
}

/**
 * Last-resort error screen. It never clears user data: a render crash is
 * usually a bad cache entry or a code bug, and wiping localStorage here would
 * destroy every transaction (and other localhost apps' data) in one click.
 */
export class ErrorBoundary extends Component<Props, State> {
    public state: State = {
        hasError: false,
        error: null
    };

    public static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error };
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('Uncaught error:', error, errorInfo);
    }

    /** Straight from the database (React state may be broken); the old
     *  localStorage copy only if the dev server can't be reached. */
    private handleBackup = async () => {
        const filename = `sduck_emergency_backup_${localISODate()}.json`;
        try {
            downloadJSON(backupFromSnapshot(await fetchSnapshot()), filename);
        } catch {
            downloadJSON(readBackupFromStorage(localStorage), filename);
        }
    };

    private handleClearCache = () => {
        REBUILDABLE_KEYS.forEach(k => { try { localStorage.removeItem(k); } catch { /* ignore */ } });
        persistClear(); // cached series and tables (IndexedDB), also rebuildable
        window.location.reload();
    };

    public render() {
        if (this.state.hasError) {
            return (
                <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
                    <div className="max-w-md w-full bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 text-center">
                        <h1 className="text-xl font-bold text-red-600 mb-4">程式發生錯誤</h1>
                        <p className="text-gray-600 dark:text-gray-300 mb-4 text-sm">
                            你的交易與日誌資料仍保存在本機資料庫（data/sduck.db），不會因此遺失。可以先下載緊急備份，再嘗試重新載入。
                        </p>
                        <div className="bg-gray-100 dark:bg-gray-900 p-3 rounded text-left text-xs font-mono text-red-500 mb-6 overflow-auto max-h-32">
                            {this.state.error?.message}
                        </div>
                        <div className="space-y-2">
                            <button
                                onClick={() => window.location.reload()}
                                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2 px-4 rounded transition-colors"
                            >
                                重新載入
                            </button>
                            <button
                                onClick={this.handleBackup}
                                className="w-full border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 font-medium py-2 px-4 rounded transition-colors"
                            >
                                下載緊急備份
                            </button>
                            <button
                                onClick={this.handleClearCache}
                                className="w-full text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 py-1.5"
                                title="只清除行情快取與 AI 報告快取，交易、日誌、現金不受影響"
                            >
                                清除快取後重新載入（不影響交易資料）
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}
