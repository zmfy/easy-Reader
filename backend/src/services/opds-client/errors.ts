import { OpdsFetchError } from './fetch';
import { OpdsParseError } from './parse';

// 书源出错时给用户看的中文原因；不是书源错误时返回 null
export function opdsErrorReason(err: unknown): string | null {
  if (err instanceof OpdsParseError) return '不是 OPDS 目录';
  if (!(err instanceof OpdsFetchError)) return null;
  switch (err.code) {
    case 'auth': return '用户名或密码不对';
    case 'timeout': return '连接超时';
    case 'network': return '连不上';
    case 'not_found': return '书源里没有这个地址';
    case 'too_large': return '书源返回的内容太大';
    case 'bad_url': return '书源地址不合法';
    default: return `书源返回错误（HTTP ${err.status ?? '?'}）`;
  }
}
