import React, { useRef } from 'react';
import { Card } from './ui/Card';
import { Button } from './ui/Button';
import { Download, Upload, Trash2 } from 'lucide-react';
import { parseBackup, type ParsedBackup } from '../utils/backup';
import { notify } from '../utils/notify';

interface SettingsProps {
    onImport: (backup: ParsedBackup) => void;
    onExport: () => void;
    onExportCSV: () => void;
    onReset: () => void;
}

const describeBackup = (b: ParsedBackup): string => {
    if (b.kind === 'legacy') {
        return `舊版備份：${b.transactions.length} 筆交易。\n匯入後會覆蓋目前所有交易（日誌、現金不受影響）。`;
    }
    const { transactions, dailyNotes, cash } = b.data;
    return [
        `完整備份${b.data.exportedAt ? `（${b.data.exportedAt.slice(0, 10)} 匯出）` : ''}：`,
        `・交易 ${transactions.length} 筆`,
        `・日誌 ${dailyNotes.length} 則`,
        `・現金 TWD ${cash.TWD.toLocaleString()}／USD ${cash.USD.toLocaleString()}／JPY ${cash.JPY.toLocaleString()}`,
        ...(b.data.ledger ? [`・記帳 ${b.data.ledger.entries.length} 筆`] : []),
        '・匯率、價格與設定',
        '',
        '匯入後會覆蓋以上所有目前資料，確定嗎？',
    ].join('\n');
};

export const Settings: React.FC<SettingsProps> = ({ onImport, onExport, onExportCSV, onReset }) => {
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            try {
                const backup = parseBackup(JSON.parse(event.target?.result as string));
                if (confirm(describeBackup(backup))) {
                    onImport(backup);
                }
            } catch (error) {
                notify(error instanceof SyntaxError ? '無法解析 JSON 檔案。' : (error as Error).message, { kind: 'error' });
            }
            if (fileInputRef.current) fileInputRef.current.value = '';
        };
        reader.readAsText(file);
    };

    return (
        <Card title="資料管理">
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
                完整備份包含交易、日誌、投資論點、整個記帳模式、現金、匯率、價格與各項規則設定（不含聊天紀錄與 AI 報告）；也能匯入舊版（只有交易）的備份檔。
            </p>
            <div className="flex flex-col sm:flex-row gap-4 flex-wrap">
                <Button
                    variant="secondary"
                    onClick={onExport}
                    className="flex items-center gap-2"
                    title="匯出完整備份（JSON）"
                >
                    <Download className="w-4 h-4" />
                    完整備份 (JSON)
                </Button>

                <Button
                    variant="secondary"
                    onClick={onExportCSV}
                    className="flex items-center gap-2"
                    title="匯出交易紀錄 CSV"
                >
                    <Download className="w-4 h-4" />
                    匯出交易 CSV
                </Button>

                <div className="relative">
                    <input
                        type="file"
                        ref={fileInputRef}
                        accept=".json"
                        className="hidden"
                        onChange={handleFileChange}
                    />
                    <Button
                        variant="secondary"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-2"
                    >
                        <Upload className="w-4 h-4" />
                        匯入備份
                    </Button>
                </div>

                <div className="flex-1 sm:text-right">
                    <Button
                        variant="danger"
                        onClick={() => {
                            if (confirm('確定要刪除所有交易、日誌、現金與價格資料嗎？此動作無法復原，建議先匯出完整備份。')) {
                                onReset();
                            }
                        }}
                        className="flex items-center gap-2 w-full sm:w-auto justify-center"
                    >
                        <Trash2 className="w-4 h-4" />
                        清除所有資料
                    </Button>
                </div>
            </div>
        </Card>
    );
};
