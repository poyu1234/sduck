// ------------------------------------------------------------
// /api/data/* — the web app's read/write API for the SQLite store.
// Mounted by the gateway (server/marketApi.ts).
//
//   GET  /api/data/snapshot  → DataSnapshot + { empty }
//   GET  /api/data/rev       → { rev }   (cheap poll for outside changes)
//   POST /api/data/batch     → DataBatchResult  (upserts/deletes/settings)
//   POST /api/data/import    → { rev }   (replace all: backup restore)
//   POST /api/data/reset     → { rev }
//   GET  /api/data/backup    → BackupStatus (scheduled backups, server/autoBackup.ts)
//   GET  /api/data/backup/file?name=  → one backup file
//   POST /api/data/backup/run         → BackupFile
//   POST /api/data/backup/choose      → { folder } (a folder dialog on this machine)
// ------------------------------------------------------------

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db/schema';
import { createBackupService } from './autoBackup';
import { applyBatch, getRev, importAll, isEmpty, readSnapshot, resetData, ValidationError } from './db/store';
import type { DataBatch, DataImport } from '../src/types/data';

const MAX_BODY_BYTES = 20 * 1024 * 1024;

function readJson(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new ValidationError('request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
            } catch {
                reject(new ValidationError('invalid JSON'));
            }
        });
        req.on('error', reject);
    });
}

function send(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
}

const asObject = (v: unknown): Record<string, unknown> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ValidationError('body must be an object');
    return v as Record<string, unknown>;
};

/** Returns a handler that answers /api/data/* and returns false for anything else. */
export function createDataApi(dbPath: string) {
    let db: DatabaseSync | null = null;
    // Opened on first use so `vite build` never touches the database
    const getDb = () => (db ??= openDatabase(dbPath));

    const backup = createBackupService(getDb);

    async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
        const url = req.url ?? '';
        if (!url.startsWith('/api/data/')) return false;
        const route = `${req.method} ${url.split('?')[0]}`;

        try {
            switch (route) {
                case 'GET /api/data/snapshot': {
                    const d = getDb();
                    send(res, 200, { ...readSnapshot(d), empty: isEmpty(d) });
                    break;
                }
                case 'GET /api/data/rev':
                    send(res, 200, { rev: getRev(getDb()) });
                    break;
                case 'POST /api/data/batch': {
                    const body = asObject(await readJson(req));
                    if (typeof body.baseRev !== 'number') throw new ValidationError('baseRev is required');
                    send(res, 200, applyBatch(getDb(), body as unknown as DataBatch));
                    break;
                }
                case 'POST /api/data/import': {
                    const body = asObject(await readJson(req));
                    if (!Array.isArray(body.trades) || !Array.isArray(body.journalNotes)) {
                        throw new ValidationError('trades and journalNotes arrays are required');
                    }
                    send(res, 200, { rev: importAll(getDb(), { settings: {}, ...body } as DataImport) });
                    break;
                }
                case 'POST /api/data/reset':
                    send(res, 200, { rev: resetData(getDb()) });
                    break;
                case 'GET /api/data/backup':
                    send(res, 200, await backup.status());
                    break;
                case 'GET /api/data/backup/file':
                    send(res, 200, JSON.parse(await backup.read(new URL(url, 'http://localhost').searchParams.get('name') ?? '')));
                    break;
                case 'POST /api/data/backup/run':
                    send(res, 200, await backup.run());
                    break;
                case 'POST /api/data/backup/choose':
                    send(res, 200, { folder: await backup.chooseFolder() });
                    break;
                default:
                    send(res, 404, { error: `no route ${route}` });
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (error instanceof ValidationError) {
                send(res, 400, { error: message });
            } else {
                console.error('[data] request failed:', route, error);
                send(res, 500, { error: message });
            }
        }
        return true;
    }
    return Object.assign(handle, { backup });
}
