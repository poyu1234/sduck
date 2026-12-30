import React, { useRef, useState } from 'react';
import { Image as ImageIcon, Lock, Upload, X } from 'lucide-react';
import { Button } from './Button';
import type { StatementImage } from '../../services/ai';
import { readStatementFile, STATEMENT_FILES, STATEMENT_IMAGES, StatementFileError } from '../../services/statementFile';

interface StatementInputProps {
    text: string;
    onText: (text: string) => void;
    /** Pictures are accepted when given */
    image?: { name: string; data: StatementImage } | null;
    onImage?: (image: { name: string; data: StatementImage } | null) => void;
    placeholder: string;
    label: string;
    disabled?: boolean;
    rows?: number;
    /** The main button, beside 上傳檔案 */
    children: React.ReactNode;
}

/** Paste or upload (or drop) a statement: CSV, Excel, PDF, and pictures where they are useful. */
export const StatementInput: React.FC<StatementInputProps> = ({ text, onText, image, onImage, placeholder, label, disabled = false, rows = 5, children }) => {
    const input = useRef<HTMLInputElement>(null);
    const [error, setError] = useState('');
    const [reading, setReading] = useState(false);
    const [locked, setLocked] = useState<File | null>(null);
    const [password, setPassword] = useState('');
    const [dragging, setDragging] = useState(false);

    const load = async (file: File, secret = '') => {
        setError('');
        if (file.type.startsWith('image/') && !onImage) { setError('這裡只能用文字或表格檔（CSV、Excel、PDF）'); return; }
        setReading(true);
        try {
            const source = await readStatementFile(file, secret);
            if ('image' in source) { onImage?.({ name: file.name, data: source.image }); onText(''); }
            else { onText(source.text); onImage?.(null); }
            setLocked(null);
            setPassword('');
        } catch (e) {
            if (e instanceof StatementFileError && e.needsPassword) setLocked(file); else setLocked(null);
            setError(e instanceof Error ? e.message : '讀取檔案失敗');
        } finally {
            setReading(false);
        }
    };

    return (
        <div>
            {image ? (
                <div className="flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900 p-3 text-sm text-gray-800 dark:text-gray-200">
                    <ImageIcon className="w-4 h-4 shrink-0" /><span className="flex-1 truncate">{image.name}</span>
                    <button type="button" onClick={() => onImage?.(null)} aria-label="移除圖片" className="p-1 rounded text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"><X className="w-4 h-4" /></button>
                </div>
            ) : (
                <textarea
                    value={text}
                    onChange={e => onText(e.target.value)}
                    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={e => { const file = e.dataTransfer.files[0]; setDragging(false); if (file) { e.preventDefault(); load(file); } }}
                    rows={rows}
                    aria-label={label}
                    placeholder={placeholder}
                    className={`w-full text-sm p-3 rounded-lg border bg-gray-50 dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono whitespace-pre overflow-x-auto privacy-blur ${dragging ? 'border-blue-500 ring-2 ring-blue-500' : 'border-gray-300 dark:border-gray-600'}`}
                />
            )}
            {locked && (
                <form className="flex items-center gap-2 mt-2" onSubmit={e => { e.preventDefault(); if (password) load(locked, password); }}>
                    <Lock className="w-4 h-4 text-gray-500 shrink-0" />
                    <input type="password" value={password} onChange={e => setPassword(e.target.value)} autoFocus autoComplete="off" aria-label={`${locked.name} 的密碼`}
                        placeholder="PDF 密碼（常是身分證字號）"
                        className="flex-1 min-w-0 px-3 h-8 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    <Button size="sm" type="submit" disabled={!password || reading}>開啟</Button>
                </form>
            )}
            <div className="flex items-center gap-2 mt-2 flex-wrap">
                {children}
                <Button variant="secondary" onClick={() => input.current?.click()} disabled={disabled || reading} className="gap-2">
                    <Upload className="w-4 h-4" />{reading ? '讀取中…' : '上傳檔案'}
                </Button>
                <input ref={input} type="file" className="hidden" accept={onImage ? `${STATEMENT_FILES},${STATEMENT_IMAGES}` : STATEMENT_FILES}
                    onChange={e => { const file = e.target.files?.[0]; if (file) load(file); e.target.value = ''; }} />
                {error && <span role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</span>}
            </div>
        </div>
    );
};
