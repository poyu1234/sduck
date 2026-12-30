import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, History } from 'lucide-react';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Segmented } from './ui/Segmented';
import { flushWrites, useSetting } from '../services/dataStore';
import { backupStatus, chooseBackupFolder, readBackupFile, runBackup } from '../services/autoBackup';
import { DEFAULT_AUTO_BACKUP, type BackupStatus } from '../types/data';
import { parseBackup, type ParsedBackup } from '../utils/backup';
import { notify } from '../utils/notify';

const INTERVALS = [{ value: '6', label: '每 6 小時' }, { value: '24', label: '每天' }, { value: '168', label: '每週' }] as const;
const KEEP = [{ value: '7', label: '7 份' }, { value: '30', label: '30 份' }, { value: '90', label: '90 份' }] as const;
const when = (ms: number) => new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const size = (bytes: number) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
const failed = (error: unknown) => notify(error instanceof Error ? error.message : String(error), { kind: 'error' });

/** 資料與設定 → 自動備份: folder, schedule, what is there, and restoring from it. */
export const AutoBackupCard: React.FC<{ onImport: (backup: ParsedBackup) => void | Promise<void> }> = ({ onImport }) => {
    const [stored, setConfig] = useSetting('auto_backup');
    const config = { ...DEFAULT_AUTO_BACKUP, ...stored };
    const [folder, setFolder] = useState(config.folder);
    const [status, setStatus] = useState<BackupStatus | null>(null);
    const [busy, setBusy] = useState(false);
    const [showFiles, setShowFiles] = useState(false);

    const refresh = useCallback(() => backupStatus().then(setStatus).catch(() => setStatus(null)), []);
    useEffect(() => { refresh(); }, [refresh]);
    // Another window may have changed the folder
    useEffect(() => { setFolder(config.folder); }, [config.folder]);

    /** The server reads the settings from the database, so they have to be there first. */
    const apply = async (patch: Partial<typeof config>) => {
        setConfig(prev => ({ ...DEFAULT_AUTO_BACKUP, ...prev, ...patch }));
        await flushWrites();
    };

    const backUpNow = async () => {
        const file = await runBackup();
        notify(`已備份 ${file.name}`, { kind: 'success' });
    };

    const withBusy = (job: () => Promise<void>) => async () => {
        setBusy(true);
        try { await job(); } catch (error) { failed(error); } finally { await refresh(); setBusy(false); }
    };

    const applyFolder = (path: string) => withBusy(async () => {
        if (!path.trim()) throw new Error('請先選擇或輸入備份資料夾');
        await apply({ folder: path.trim(), enabled: true });
        // The first backup right away: a wrong path shows now, not tomorrow
        await backUpNow();
    })();

    const pick = withBusy(async () => {
        const path = await chooseBackupFolder();
        if (path) { setFolder(path); await apply({ folder: path, enabled: true }); await backUpNow(); }
    });

    const restore = (name: string, at: number) => withBusy(async () => {
        const backup = parseBackup(await readBackupFile(name));
        if (backup.kind !== 'v2') throw new Error('不支援的備份格式');
        const { transactions, ledger, dailyNotes } = backup.data;
        if (!confirm(`還原 ${when(at)} 的備份？\n\n・交易 ${transactions.length} 筆\n・記帳 ${ledger?.entries.length ?? 0} 筆\n・日誌 ${dailyNotes.length} 則\n\n目前的資料會被取代。還原前會先把目前的資料另外備份一份。`)) return;
        await flushWrites();
        await runBackup();
        await onImport(backup);
    })();

    const latest = status?.files[0];
    return (
        <Card title="自動備份" action={
            <label className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-300 cursor-pointer">
                <input type="checkbox" className="accent-blue-600" checked={config.enabled && !!config.folder} disabled={busy || !config.folder}
                    onChange={e => { const enabled = e.target.checked; withBusy(() => apply({ enabled }))(); }} />
                啟用
            </label>
        }>
            <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-2">
                    <div className="flex-1 min-w-52">
                        <Input label="備份資料夾" value={folder} onChange={e => setFolder(e.target.value)} placeholder="~/Documents/Sduck 備份"
                            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) applyFolder(folder); }} />
                    </div>
                    {folder.trim() !== config.folder && folder.trim() !== '' && <Button onClick={() => applyFolder(folder)} disabled={busy}>使用這個資料夾</Button>}
                    {status?.supportsPicker && <Button variant="secondary" onClick={pick} disabled={busy} className="gap-2"><FolderOpen className="w-4 h-4" />選擇</Button>}
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-3 text-xs text-gray-500 dark:text-gray-400">
                    <div className="space-y-1"><div>多久一次</div><Segmented label="多久備份一次" value={String(config.everyHours)} options={INTERVALS} onChange={v => { withBusy(() => apply({ everyHours: Number(v) }))(); }} /></div>
                    <div className="space-y-1"><div>保留最近</div><Segmented label="保留幾份" value={String(config.keep)} options={KEEP} onChange={v => { withBusy(() => apply({ keep: Number(v) }))(); }} /></div>
                </div>

                {config.folder && status && (
                    <div className="space-y-1 text-sm">
                        {status.error ? (
                            <div className="flex items-start gap-2 text-red-600 dark:text-red-400"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><span>上次備份失敗：{status.error}</span></div>
                        ) : latest ? (
                            <div className="flex items-start gap-2 text-gray-700 dark:text-gray-200"><CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                <span>上次備份 {when(latest.at)}（{size(latest.bytes)}），共 {status.files.length} 份{status.nextAt !== null && `，下次約 ${when(status.nextAt)}`}</span></div>
                        ) : <div className="text-gray-500 dark:text-gray-400">還沒有備份</div>}
                    </div>
                )}

                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={busy || !config.folder} onClick={withBusy(async () => { await flushWrites(); await backUpNow(); })}>立即備份</Button>
                    {!!status?.files.length && <Button size="sm" variant="ghost" className="gap-1.5" aria-expanded={showFiles} onClick={() => setShowFiles(v => !v)}><History className="w-4 h-4" />從備份還原</Button>}
                </div>
                {showFiles && status && (
                    <ul className="max-h-56 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700/60 text-sm">
                        {status.files.map(f => (
                            <li key={f.name} className="flex items-center gap-3 py-1.5">
                                <span className="flex-1 tabular-nums text-gray-700 dark:text-gray-200">{new Date(f.at).getFullYear()}/{when(f.at)}</span>
                                <span className="text-xs text-gray-500 dark:text-gray-400 tabular-nums">{size(f.bytes)}</span>
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => restore(f.name, f.at)}>還原</Button>
                            </li>
                        ))}
                    </ul>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400">
                    Sduck 執行時才會備份；關著的時候錯過的，下次開啟會補上。另外會保留最近 12 個月每月的最後一份。備份檔沒有加密，內容包含所有交易與記帳。
                </p>
            </div>
        </Card>
    );
};
