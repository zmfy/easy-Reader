import fs from 'fs';
import os from 'os';
import path from 'path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'opds-lan-'));

/* eslint-disable @typescript-eslint/no-var-requires */
const { getDb } = require('../../../src/db');
const { createSource, updateSource, getSource, getSourceForFetch } = require('../../../src/services/opds-client/sources');
const { _setLookupForTesting } = require('../../../src/services/opds-client/fetch');
/* eslint-enable @typescript-eslint/no-var-requires */

const db = getDb();
beforeEach(() => db.prepare('DELETE FROM opds_sources').run());
afterEach(() => _setLookupForTesting(null));

describe('局域网书源标记（防 DNS 重绑定）', () => {
  it('第一次使用时按当时的解析结果判断并保存；之后不再重新判断', async () => {
    const calls: string[] = [];
    _setLookupForTesting(async (h: string) => { calls.push(h); return [{ address: '192.168.1.10', family: 4 }]; });
    const v = createSource(db, { name: 'NAS', url: 'http://nas.lan:8083/opds' });
    expect(getSource(db, v.id).isLan ?? null).toBeNull();
    expect((await getSourceForFetch(db, v.id)).isLan).toBe(true);
    expect(getSource(db, v.id).isLan).toBe(true);
    // 域名之后改解析到别处：已保存的判断不变（再次取用不再解析）
    _setLookupForTesting(async () => [{ address: '93.184.216.34', family: 4 }]);
    expect((await getSourceForFetch(db, v.id)).isLan).toBe(true);
    expect(calls).toEqual(['nas.lan']);
  });

  it('公网书源记为 false：之后域名改解析到内网也不会变成局域网书源', async () => {
    _setLookupForTesting(async () => [{ address: '93.184.216.34', family: 4 }]);
    const v = createSource(db, { name: 'Pub', url: 'https://pub.test/opds' });
    expect((await getSourceForFetch(db, v.id)).isLan).toBe(false);
    _setLookupForTesting(async () => [{ address: '10.0.0.5', family: 4 }]);
    expect((await getSourceForFetch(db, v.id)).isLan).toBe(false);
  });

  it('改了书源地址就重新判断；只改名称不重新判断', async () => {
    _setLookupForTesting(async () => [{ address: '93.184.216.34', family: 4 }]);
    const v = createSource(db, { name: 'S', url: 'https://pub.test/opds' });
    await getSourceForFetch(db, v.id);
    updateSource(db, v.id, { name: 'S2' });
    expect(getSource(db, v.id).isLan).toBe(false);
    updateSource(db, v.id, { url: 'http://192.168.1.20/opds' });
    expect(getSource(db, v.id).isLan ?? null).toBeNull();
    expect((await getSourceForFetch(db, v.id)).isLan).toBe(true);
  });

  it('不存在的书源返回 undefined', async () => {
    expect(await getSourceForFetch(db, 'nope')).toBeUndefined();
  });
});
