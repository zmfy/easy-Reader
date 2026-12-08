import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import bcrypt from 'bcryptjs';
import type { AddressInfo } from 'net';
import type { Server } from 'http';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-password-weak-'));
process.env.DATA_DIR = DATA;
process.env.BOOKS_DIR = DATA;

jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authAllowingPasswordChange: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
      (req as unknown as { user: unknown }).user = { userId: 'u1', role: 'admin' };
      next();
    },
  };
});

/* eslint-disable @typescript-eslint/no-var-requires */
const authRoutes = require('../../src/routes/auth').default;
const { getDb } = require('../../src/db');
/* eslint-enable @typescript-eslint/no-var-requires */

let server: Server;
let url: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  await new Promise<void>(r => { server = app.listen(0, () => r()); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/password`;
});
afterAll(async () => { await new Promise<void>(r => server.close(() => r())); });

beforeEach(() => {
  const db = getDb();
  db.prepare('DELETE FROM users').run();
  db.prepare("INSERT INTO users (id, username, password_hash, role, must_change_password) VALUES ('u1', 'admin', ?, 'admin', 1)")
    .run(bcrypt.hashSync('admin123', 4));
});

async function change(body: Record<string, unknown>) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: 'admin123', ...body }) });
  return { status: res.status, body: await res.json() };
}

function storedHash(): string {
  return (getDb().prepare("SELECT password_hash FROM users WHERE id = 'u1'").get() as { password_hash: string }).password_hash;
}

describe('POST /auth/password 简单密码选项', () => {
  it('不勾选时仍要求强密码', async () => {
    const r = await change({ newPassword: '12345678' });
    expect(r.status).toBe(422);
    expect(r.body.message).toContain('大写');
    expect(bcrypt.compareSync('admin123', storedHash())).toBe(true);
  });

  it('确认风险（allowWeak）后接受简单密码，并解除必须改密码', async () => {
    const r = await change({ newPassword: '12345678', allowWeak: true });
    expect(r.status).toBe(200);
    expect(r.body.data.user.mustChangePassword).toBe(false);
    expect(bcrypt.compareSync('12345678', storedHash())).toBe(true);
  });

  it('简单密码也不能太短，也不能是初始密码', async () => {
    expect((await change({ newPassword: '1234567', allowWeak: true })).status).toBe(422);
    const r = await change({ newPassword: 'admin123', allowWeak: true });
    expect(r.status).toBe(422);
    expect(bcrypt.compareSync('admin123', storedHash())).toBe(true);
  });

  it('强密码在勾选与否时都能用', async () => {
    expect((await change({ newPassword: 'Abcdef1!', allowWeak: true })).status).toBe(200);
  });
});
