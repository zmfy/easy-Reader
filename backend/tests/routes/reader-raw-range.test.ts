import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-raw-range-'));
const BOOKS = fs.mkdtempSync(path.join(os.tmpdir(), 'reader-raw-range-books-'));
process.env.DATA_DIR = DATA;
process.env.BOOKS_DIR = BOOKS;

jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authMiddleware: (req: express.Request, res: express.Response, next: express.NextFunction) => {
      (req as unknown as { user: unknown }).user = { userId: 'u1', role: 'admin' };
      next();
    },
  };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const readerRoutes = require('../../src/routes/reader').default;
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

const PDF_PATH = path.join(BOOKS, 'p1.pdf');
let pdfBytes: Buffer;

let server: Server;
let base: string;
beforeAll(async () => {
  fs.copyFileSync(path.join(__dirname, '../fixtures/pdf-tools/qpdf-user.pdf'), PDF_PATH);
  pdfBytes = fs.readFileSync(PDF_PATH);
  const db = getDb();
  db.prepare('DELETE FROM books').run();
  db.prepare('INSERT INTO books (id, title, file_path, file_format, status) VALUES (?, ?, ?, ?, ?)')
    .run('p1', 'PDF', PDF_PATH, 'pdf', 'normal');
  const app = express();
  app.use('/api/reader', readerRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/reader/p1/raw`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

describe('GET /reader/:id/raw 分段读取', () => {
  it('不带 Range 时返回整个文件，并声明支持 Range', async () => {
    const res = await fetch(base);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await res.arrayBuffer()).equals(pdfBytes)).toBe(true);
  });

  it('带 Range 时只返回请求的片段（206 + Content-Range 带总大小）', async () => {
    const res = await fetch(base, { headers: { Range: 'bytes=10-29' } });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes 10-29/${pdfBytes.length}`);
    expect(Buffer.from(await res.arrayBuffer()).equals(pdfBytes.subarray(10, 30))).toBe(true);
  });

  it('范围超出文件大小时返回 416，并告知实际大小', async () => {
    const res = await fetch(base, { headers: { Range: `bytes=${pdfBytes.length + 100}-` } });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe(`bytes */${pdfBytes.length}`);
  });
});
