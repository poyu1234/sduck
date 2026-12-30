import { useState } from 'react';
import { FileSearch, Sparkles } from 'lucide-react';
import type { StatementImage, StatementSource } from '../../services/ai';
import { Button } from '../ui/Button';
import { StatementInput } from '../ui/StatementInput';
import { LEDGER_ACCENT } from './ledgerUi';

interface StatementReaderProps<T> {
    label: string;
    placeholder: string;
    /** Reads the table here; null when the layout isn't recognized */
    parse: (text: string) => T[] | null;
    parseWithAI: (source: StatementSource) => Promise<T[]>;
    onRead: (rows: T[]) => void | Promise<void>;
    action: string;
}

/** A statement from paste or file to rows: read on this machine first, by Gemini only when the user says so. */
export function StatementReader<T>({ label, placeholder, parse, parseWithAI, onRead, action }: StatementReaderProps<T>) {
    const [text, setText] = useState('');
    const [image, setImage] = useState<{ name: string; data: StatementImage } | null>(null);
    const [unreadable, setUnreadable] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const change = (next: string) => { setText(next); setUnreadable(false); setError(''); };
    const run = async (read: () => Promise<T[]>) => {
        setBusy(true);
        setError('');
        try {
            const rows = await read();
            if (rows.length === 0) { setError('沒有讀到任何資料列，請確認內容包含表頭與明細。'); return; }
            await onRead(rows);
            setText('');
            setImage(null);
            setUnreadable(false);
        } catch (e) {
            setError(e instanceof Error ? e.message : '讀取失敗');
        } finally {
            setBusy(false);
        }
    };
    const start = () => {
        const rows = parse(text);
        if (rows) run(async () => rows); else setUnreadable(true);
    };

    return (
        <div>
            <StatementInput text={text} onText={change} image={image} onImage={next => { setImage(next); setUnreadable(false); setError(''); }} label={label} placeholder={placeholder} disabled={busy} rows={4}>
                {image
                    ? <Button className={`${LEDGER_ACCENT.button} gap-2`} disabled={busy} onClick={() => run(() => parseWithAI({ image: image.data }))}><Sparkles size={16} />{busy ? '讀取中…' : '用 Gemini 讀圖片'}</Button>
                    : <Button className={`${LEDGER_ACCENT.button} gap-2`} disabled={busy || !text.trim()} onClick={start}><FileSearch size={16} />{action}</Button>}
            </StatementInput>
            {image && <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">圖片會原樣送到 Gemini，裡面的帳號、姓名無法先遮掉；介意的話先裁掉再上傳。</p>}
            {unreadable && (
                <div className="mt-3 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-900/20 p-3 text-sm text-amber-900 dark:text-amber-200">
                    <p>認不出這個版面的欄位。確認有貼到表頭那一列，或交給 Gemini 讀取（帳號與身分證字號會先遮掉）。</p>
                    <Button size="sm" variant="secondary" className="mt-2 gap-1.5" disabled={busy} onClick={() => run(() => parseWithAI({ text }))}><Sparkles size={14} />{busy ? '讀取中…' : '用 Gemini 讀取'}</Button>
                </div>
            )}
            {error && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
        </div>
    );
}
