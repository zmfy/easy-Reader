import fs from 'fs';
import os from 'os';
import path from 'path';
import iconv from 'iconv-lite';
import { TxtParser } from '../../../../src/plugins/parser-txt';
import { buildLineIndex, buildPatternSummary, lineShape } from '../../../../src/services/txt-organize/patterns/summary';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'txt-pat-'));
const write = (name: string, buf: Buffer | string) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, buf);
  return f;
};
const loaded = async (f: string) => {
  const p = new TxtParser();
  await p.load(f);
  return p;
};
const BODY = '这是一段很长的正文，'.repeat(8);
const hui = (vol: string, n: number) => `${vol} 第${n}回　某某某某　某某某某\n${BODY}\n${BODY}\n`;

describe('lineShape', () => {
  it('同一写法同形状，数字归一', () => {
    expect(lineShape('上卷 第一回　灵根育孕源流出　心性修持大道生')).toBe(lineShape('下卷 第一百回　径回东土　五圣成真'));
    expect(lineShape('第十回：老龙王拙计犯天条')).toBe(lineShape('第12回：某某'));
    expect(lineShape('第１２回：某某')).toBe(lineShape('第12回：某某'));
    expect(lineShape('上卷 第一回　灵根')).not.toBe(lineShape('第一回　灵根'));
  });
});

describe('buildLineIndex', () => {
  it('只收 ≤60 字的非空行，charsBefore 累计非空行字数（GB18030 与 UTF-8 一致）', async () => {
    const long = '长'.repeat(80);
    const text = `第一章 开端\n\n${long}\n  第二章  \n尾行`;
    const files = [write('u8.txt', text), write('gb.txt', iconv.encode(text, 'gb18030'))];
    for (const f of files) {
      const idx = await buildLineIndex(f);
      expect(idx.totalLines).toBe(5);
      expect(idx.nonEmptyLines).toBe(4);
      expect(idx.shortLines).toEqual([
        { lineNo: 0, text: '第一章 开端' },
        { lineNo: 3, text: '第二章' },
        { lineNo: 4, text: '尾行' },
      ]);
      expect(idx.charsBefore(0)).toBe(0);
      expect(idx.charsBefore(3)).toBe(6 + 80);
      expect(idx.charsBefore(4)).toBe(6 + 80 + 3);
      expect(idx.charsBefore(99)).toBe(6 + 80 + 3 + 2);
    }
  });
});

describe('buildPatternSummary', () => {
  const book = { title: '测试书', author: '某人', fileSize: 12345 };
  const xiyou = () => {
    let t = '';
    for (let i = 1; i <= 12; i++) t += hui('上卷', i);
    for (let i = 1; i <= 12; i++) t += hui('下卷', i);
    t += '偶然一行\n偶然另一行\n';
    return write('xy.txt', t);
  };

  it('出现 ≥3 次的形状入摘要，按次数×均匀度排序，样例头/中/尾，附规则对照与书信息', async () => {
    const f = xiyou();
    const s = await buildPatternSummary(await buildLineIndex(f), await loaded(f), book);
    expect(s).toContain('测试书');
    expect(s).toContain('12345');
    expect(s).toContain('总行数');
    expect(s).toContain('规则切出');
    expect(s).toContain('#卷 第#回·全角空格…');
    expect(s).toContain('#卷 第#回·全角空格…');
    expect(s).not.toContain('偶然一行'); // 只出现 1 次的不入摘要
    // 样例：头 / 中 / 尾，最多 5 个
    const block = s.split('形状「#卷 第#回·全角空格…」')[1].split('形状「')[0];
    const sampleCount = (block.match(/第\d+行：/g) || []).length;
    expect(sampleCount).toBeGreaterThanOrEqual(3);
    expect(sampleCount).toBeLessThanOrEqual(5);
    expect(block).toContain('第1行：上卷 第1回');
  });

  it('最多 40 类，总长 ≤ 15000', async () => {
    let t = '';
    // 100 种不同形状，每种 5 次
    for (let k = 0; k < 100; k++) {
      const pre = String.fromCharCode(0x4e00 + k * 7) + String.fromCharCode(0x4e01 + k * 7);
      for (let i = 1; i <= 5; i++) t += `${pre}第${i}节 ${'标题很长'.repeat(10)}\n${BODY}\n`;
    }
    const f = write('many.txt', t);
    const s = await buildPatternSummary(await buildLineIndex(f), await loaded(f), book);
    expect(s.length).toBeLessThanOrEqual(15000);
    expect((s.match(/形状「/g) || []).length).toBeLessThanOrEqual(40);
  });
});
