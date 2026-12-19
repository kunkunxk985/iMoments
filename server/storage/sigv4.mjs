// Zero-dependency AWS Signature V4 signing & S3/COS region/key utilities.
import { createHash, createHmac } from 'node:crypto';

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function hmacRaw(key, data) {
  return createHmac('sha256', key).update(data, typeof data === 'string' ? 'utf8' : undefined).digest();
}

function awsSigningKey(secret, dateStamp, region, service) {
  const kDate = hmacRaw(`AWS4${secret}`, dateStamp);
  const kRegion = hmacRaw(kDate, region);
  const kService = hmacRaw(kRegion, service);
  return hmacRaw(kService, 'aws4_request');
}

export function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function encodeObjectKey(key) {
  return String(key || '').split('/').map(part => encodeRfc3986(part)).join('/');
}

export function cleanObjectKey(objectPath) {
  const clean = String(objectPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\') || /[\u0000-\u001f]/.test(clean)) {
    throw Object.assign(new Error('invalid_object_path'), { code: 'invalid_input', status: 400 });
  }
  return clean;
}

export function amzTimestamp(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

export function buildAwsSigV4({
  method,
  path,
  host,
  query = '',
  headers = {},
  payload,
  accessKeyId,
  secretAccessKey,
  region,
  service = 's3',
  amzDate,
}) {
  const body = payload == null ? Buffer.alloc(0) : Buffer.from(payload);
  const payloadHash = sha256Hex(body);
  const signed = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value == null || value === '') continue;
    signed[String(name).toLowerCase()] = String(value).trim().replace(/\s+/g, ' ');
  }
  signed.host = host;
  signed['x-amz-date'] = amzDate;
  signed['x-amz-content-sha256'] = payloadHash;
  const names = Object.keys(signed).sort();
  const canonicalHeaders = names.map(name => `${name}:${signed[name]}\n`).join('');
  const canonicalRequest = `${method.toUpperCase()}\n${path}\n${query}\n${canonicalHeaders}\n${names.join(';')}\n${payloadHash}`;
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  const signature = createHmac('sha256', awsSigningKey(secretAccessKey, dateStamp, region, service)).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  return { authorization, signature, canonicalRequest, stringToSign, payloadHash, headers: signed };
}

export function inferS3Region(endpoint, explicit = '') {
  const given = String(explicit || '').trim();
  if (given) return given;
  let host = '';
  try {
    host = new URL(String(endpoint || '').includes('://') ? endpoint : `https://${endpoint}`).hostname.toLowerCase();
  } catch {
    return 'us-east-1';
  }
  const cos = host.match(/(?:^|\.)cos\.([a-z0-9-]+)\.myqcloud\.com$/);
  if (cos) return cos[1];
  const aws = host.match(/(?:^|\.)s3[.-]([a-z0-9-]+)\.amazonaws\.com$/);
  if (aws && aws[1] && aws[1] !== 'amazonaws') return aws[1];
  return 'us-east-1';
}
