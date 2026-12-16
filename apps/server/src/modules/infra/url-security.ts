import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppError } from './errors.js';

function isPrivateIpv4(address: string): boolean {
  const octets = address.split('.').map((part) => Number.parseInt(part, 10));
  if (octets.length !== 4 || octets.some((part) => !Number.isFinite(part))) {
    return true;
  }
  const [a = 0, b = 0] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === '::' || normalized === '::1') {
    return true;
  }
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    return isIP(mapped) === 4 ? isPrivateIpv4(mapped) : true;
  }
  return (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb') ||
    normalized.startsWith('ff')
  );
}

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    return isPrivateIpv4(address);
  }
  if (family === 6) {
    return isPrivateIpv6(address);
  }
  return true;
}

export async function validateModelBaseUrl(
  raw: string,
  options: { allowPrivate: boolean }
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(400, 'INVALID_MODEL_URL', '模型服务地址格式无效。');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError(400, 'INVALID_MODEL_URL', '模型服务地址只支持 HTTP 或 HTTPS。');
  }
  if (url.username || url.password) {
    throw new AppError(400, 'INVALID_MODEL_URL', '模型服务地址不能包含用户名或密码。');
  }
  if (url.search || url.hash) {
    throw new AppError(400, 'INVALID_MODEL_URL', '模型服务地址不能包含查询参数或片段。');
  }

  const hostname = url.hostname.toLowerCase();
  const explicitlyLocal =
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname === 'metadata.google.internal';

  if (options.allowPrivate) {
    return url;
  }

  if (explicitlyLocal) {
    throw new AppError(400, 'MODEL_URL_BLOCKED', '模型服务地址不能指向本地或内部主机。');
  }

  if (isIP(hostname)) {
    if (isPrivateAddress(hostname)) {
      throw new AppError(400, 'MODEL_URL_BLOCKED', '模型服务地址不能指向私有或保留地址。');
    }
    return url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new AppError(400, 'MODEL_URL_UNRESOLVABLE', '无法解析模型服务地址。');
  }

  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new AppError(400, 'MODEL_URL_BLOCKED', '模型服务地址解析到了私有或保留地址。');
  }

  return url;
}
