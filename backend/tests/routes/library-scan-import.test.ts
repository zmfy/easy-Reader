import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'library-scan-import-'));
process.env.DATA_DIR = path.join(ROOT, 'data');
process.env.BOOKS_DIR = path.join(ROOT, 'books');
process.env.JWT_SECRET = 'test-secret';

jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  const fake = (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as unknown as { user: unknown }).user = { userId: 'u-admin', role: 'admin', type: 'access' };
    next();
  };
  return { ...actual, authMiddleware: fake };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const libraryRoutes = require('../../src/routes/library').default;
const importSvc = require('../../src/services/opds-client/import');
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/library', libraryRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/library`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(ROOT, { recursive: true, force: true });
});
afterEach(() => jest.restoreAllMocks());

describe('POST /api/library/scan 与外部书源导入互斥', () => {
  it('导入进行中 → 409，不创建扫描任务', async () => {
    jest.spyOn(importSvc, 'isImportRunning').mockReturnValue(true);
    const r = await fetch(`${base}/scan`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(409);
    expect((await r.json()).message).toBe('正在从外部书源导入，请稍后再扫描');
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM scan_tasks').get().n).toBe(0);
  });
});
