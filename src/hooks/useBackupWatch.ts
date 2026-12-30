import { useEffect, useRef } from 'react';
import { backupStatus } from '../services/autoBackup';
import { notify } from '../utils/notify';

const HOUR = 3600_000;

/** Says so when scheduled backups stop working (a drive not connected, no permission), once per reason. */
export function useBackupWatch(enabled: boolean, onOpen: () => void): void {
    const open = useRef(onOpen);
    useEffect(() => { open.current = onOpen; });
    useEffect(() => {
        if (!enabled) return;
        let told = '';
        const check = () => {
            backupStatus().then(({ error }) => {
                if (error && error !== told) {
                    notify(`自動備份失敗：${error}`, { kind: 'warning', duration: 0, action: { label: '查看', onClick: () => open.current() } });
                }
                told = error ?? '';
            }).catch(() => { /* the server is away; the app says so elsewhere */ });
        };
        // After the server's first look at the schedule (20 s)
        const first = setTimeout(check, 40_000);
        const again = setInterval(check, HOUR);
        return () => { clearTimeout(first); clearInterval(again); };
    }, [enabled]);
}
