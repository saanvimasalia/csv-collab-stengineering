import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { Pool } from 'pg';
import { config } from './config';
import { AppError } from './errors';
import { parseCommentsCsv } from './lib/csv';
import { parseListQuery } from './lib/query';
import { sanitizeClientName } from './lib/validation';
import type { Notifier } from './realtime/notifier';
import { listAudit } from './services/audit';
import { listConflicts, resolveConflict, resolveConflicts } from './services/conflicts';
import { ingestRows } from './services/ingest';
import { getRecord, listRecords, updateRecord } from './services/records';
import type { ConflictStatus, ResolutionChoice } from './types';

export interface AppDeps {
  pool: Pool;
  notifier: Notifier;
  maxUploadBytes?: number;
  ingestChunkSize?: number;
}

type AsyncHandler = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

/** Who is acting. There is no login, so each browser tab sends a display name. */
const actorOf = (req: Request) => sanitizeClientName(req.header('x-client-name'));

function parseIdParam(raw: string, what: string): number {
  if (!/^\d{1,9}$/.test(raw)) throw new AppError(400, 'INVALID_ID', `${what} id must be a positive whole number`);
  return Number(raw);
}

export function createApp(deps: AppDeps): express.Express {
  const { pool, notifier } = deps;
  const maxUploadBytes = deps.maxUploadBytes ?? config.maxUploadBytes;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!/\.csv$/i.test(file.originalname)) {
        cb(new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only .csv files are accepted.'));
        return;
      }
      cb(null, true);
    },
  });

  const api = express.Router();

  api.get('/health', route(async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  }));

  // ---- Upload ---------------------------------------------------------------------------
  api.post(
    '/uploads',
    (req, res, next) =>
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) return next();
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return next(new AppError(413, 'FILE_TOO_LARGE', `File is larger than ${Math.round(maxUploadBytes / 1024 / 1024)} MB.`));
          }
          return next(new AppError(400, 'BAD_UPLOAD', `Upload rejected: ${err.message}. Send one file in the "file" field.`));
        }
        return next(err);
      }),
    route(async (req, res) => {
      if (!req.file) throw new AppError(400, 'NO_FILE', 'No file was uploaded. Send it in the "file" field.');
      const actor = actorOf(req);
      const socketId = req.header('x-socket-id');
      const uploadToken = req.header('x-upload-token') ?? '';
      const filename = req.file.originalname.slice(0, 255);

      const progress = (phase: string, processed: number, total: number) => {
        if (socketId) notifier.toClient(socketId, 'upload:progress', { uploadToken, phase, processed, total });
      };

      progress('validating', 0, 0);
      const parsed = parseCommentsCsv(req.file.buffer);
      if (parsed.rows.length === 0) {
        throw new AppError(422, 'NO_VALID_ROWS', 'None of the rows in the file are valid. Nothing was imported.', {
          invalid: parsed.errors.length,
          errors: parsed.errors.slice(0, 100),
        });
      }

      const result = await ingestRows(pool, {
        filename,
        uploadedBy: actor,
        rows: parsed.rows.map((r) => r.record),
        invalidCount: parsed.errors.length,
        chunkSize: deps.ingestChunkSize ?? config.ingestChunkSize,
        onProgress: (processed, total) => progress('saving', processed, total),
      });
      progress('done', parsed.rows.length, parsed.rows.length);

      // Broadcast only after the transaction committed, so clients never see phantom data.
      notifier.broadcast('upload:completed', { summary: result.summary });
      if (result.insertedIds.length > 0 || result.conflicts.length > 0) {
        notifier.broadcast('records:changed', { reason: 'upload', actor, uploadId: result.summary.uploadId });
      }
      if (result.conflicts.length > 0) {
        notifier.broadcast('conflicts:created', {
          uploadId: result.summary.uploadId,
          actor,
          conflicts: result.conflicts,
        });
      }

      res.status(201).json({
        ...result.summary,
        errors: parsed.errors.slice(0, 100),
        errorsTruncated: parsed.errors.length > 100,
        warnings: parsed.warnings,
      });
    }),
  );

  // ---- Records --------------------------------------------------------------------------
  api.get('/records', route(async (req, res) => {
    res.json(await listRecords(pool, parseListQuery(req.query as Record<string, unknown>)));
  }));

  api.get('/records/:id', route(async (req, res) => {
    res.json(await getRecord(pool, parseIdParam(req.params.id, 'Record')));
  }));

  api.put('/records/:id', route(async (req, res) => {
    const id = parseIdParam(req.params.id, 'Record');
    const actor = actorOf(req);
    const result = await updateRecord(pool, id, req.body ?? {}, actor);
    if (result.changed) {
      notifier.broadcast('records:changed', { reason: 'edit', actor, recordIds: [id], record: result.record });
      if (result.affected.length > 0) notifier.broadcast('conflicts:updated', { actor, conflicts: result.affected });
    }
    res.json(result);
  }));

  // ---- Conflicts ------------------------------------------------------------------------
  api.get('/conflicts', route(async (req, res) => {
    const status = (req.query.status ?? 'pending') as ConflictStatus;
    if (status !== 'pending' && status !== 'resolved') {
      throw new AppError(400, 'INVALID_QUERY', 'status must be "pending" or "resolved"');
    }
    res.json({ data: await listConflicts(pool, { status }) });
  }));

  api.post('/conflicts/:id/resolve', route(async (req, res) => {
    const id = parseIdParam(req.params.id, 'Conflict');
    const actor = actorOf(req);
    const result = await resolveConflict(pool, id, req.body?.choice as ResolutionChoice, actor);
    notifier.broadcast('conflicts:updated', { actor, conflicts: [result.conflict, ...result.affected] });
    if (result.conflict.resolution === 'use_incoming') {
      notifier.broadcast('records:changed', { reason: 'resolve', actor, recordIds: [result.record.id], record: result.record });
    }
    res.json(result);
  }));

  api.post('/conflicts/resolve-bulk', route(async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every((i) => Number.isInteger(i) && i > 0)) {
      throw new AppError(400, 'INVALID_IDS', 'ids must be a non-empty array of conflict ids (max 5000)');
    }
    const choice = req.body?.choice as ResolutionChoice;
    if (choice !== 'existing' && choice !== 'incoming') {
      throw new AppError(400, 'INVALID_CHOICE', 'choice must be "existing" or "incoming"');
    }
    const actor = actorOf(req);
    const result = await resolveConflicts(pool, ids, choice, actor);
    const updated = result.resolved.flatMap((r) => [r.conflict, ...r.affected]);
    if (updated.length > 0) notifier.broadcast('conflicts:updated', { actor, conflicts: updated });
    if (choice === 'incoming' && result.resolved.length > 0) {
      notifier.broadcast('records:changed', {
        reason: 'resolve',
        actor,
        recordIds: result.resolved.map((r) => r.record.id),
      });
    }
    res.json({
      resolved: result.resolved.map((r) => r.conflict.id),
      failed: result.failed,
    });
  }));

  // ---- Audit trail ----------------------------------------------------------------------
  api.get('/audit', route(async (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.json({ data: await listAudit(pool, Number.isFinite(limit) ? limit : 50) });
  }));

  app.use('/api', api);
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Unknown API route')));

  // ---- Errors ---------------------------------------------------------------------------
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } });
  });

  return app;
}
