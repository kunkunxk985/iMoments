// Storage facade: selects S3/COS when configured, otherwise falls back to local disk.
import { createDiskStorage } from './storage/disk.mjs';
import { createS3Storage } from './storage/s3.mjs';
import { buildAwsSigV4, inferS3Region } from './storage/sigv4.mjs';

export { createDiskStorage, createS3Storage, buildAwsSigV4, inferS3Region };

export function createConfiguredStorage(env, { dataDir, signingSecret, publicOrigin = '' } = {}) {
  const text = name => {
    const value = env?.[name];
    return typeof value === 'string' ? value.trim() : '';
  };
  const endpoint = text('S3_ENDPOINT');
  const bucket = text('S3_BUCKET');
  const accessKeyId = text('S3_ACCESS_KEY_ID');
  const secretAccessKey = text('S3_SECRET_ACCESS_KEY');
  if (endpoint && bucket && accessKeyId && secretAccessKey) {
    return createS3Storage({
      endpoint,
      bucket,
      region: inferS3Region(endpoint, text('S3_REGION')),
      accessKeyId,
      secretAccessKey,
      signingSecret,
      publicOrigin,
      publicBaseUrl: text('S3_PUBLIC_BASE_URL'),
      forcePathStyle: text('S3_FORCE_PATH_STYLE') !== '0',
    });
  }
  return createDiskStorage({ dataDir, signingSecret, publicOrigin });
}
