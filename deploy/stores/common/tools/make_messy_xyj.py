# 生成「目录混乱」的西游记样本：只改标题行，正文不动。用法：python3 make_messy_xyj.py docs/西游记.txt 输出.txt
import re, sys
src, dst = sys.argv[1], sys.argv[2]
text = open(src, encoding='gb18030').read()
lines = text.split('\n')
head = re.compile(r'^(\s*)[上下]卷 (第(.+?)回)(\s*)(.*)$')
CN = '零一二三四五六七八九'
def cn2int(s):
    if s == '一百': return 100
    v = 0; t = s
    if '十' in t:
        a, b = t.split('十'); v = (CN.index(a) if a else 1) * 10 + (CN.index(b) if b else 0)
    else: v = CN.index(t)
    return v
out = []; n = 0
for ln in lines:
    m = head.match(ln)
    if m:
        ind, hui, num, sp, name = m.groups(); k = cn2int(num); n += 1
        if 13 <= k <= 40:
            ln = f'{ind}{k}、{name}'          # 阿拉伯数字编号，阅读器的规则认不出
        else:
            ln = f'{ind}{hui}{sp}{name}'      # 去掉「上卷 / 下卷」前缀
    out.append(ln)
open(dst, 'w', encoding='gb18030', newline='').write('\n'.join(out))
print('headings changed:', n)
