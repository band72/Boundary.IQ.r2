import path from 'path';
import os from 'os';
import fs from 'fs';
import admin from 'firebase-admin';
import { createChildLogger } from '../logger.js';

const log = createChildLogger('storageUtils');

/**
 * Returns the final absolute path of the persistent uploads directory.
 */
export function getUploadsDir() {
  if (process.env.PERSISTENT_STORAGE_PATH) {
    return path.resolve(process.env.PERSISTENT_STORAGE_PATH);
  }
  return process.cwd().endsWith('server')
    ? path.join(process.cwd(), 'uploads')
    : path.join(process.cwd(), 'server', 'uploads');
}

/**
 * Returns the directory path where Multer should store uploaded files temporarily.
 * For cloud storage, this is a folder inside the system temp directory (/tmp).
 * For persistent storage, it is the configured persistent directory.
 */
export function getMulterStoragePath() {
  const type = (process.env.UPLOAD_STORAGE_TYPE || 'persistent').toLowerCase();
  if (type === 'cloud') {
    return path.join(os.tmpdir(), 'boundary-iq-uploads');
  }
  return getUploadsDir();
}

/**
 * Resolves the active GCS/Firebase Storage bucket.
 * Returns null if Firebase is not initialized.
 */
export function getGcsBucket() {
  if (!admin.apps || admin.apps.length === 0) {
    return null;
  }
  const bucketName = process.env.GCS_BUCKET_NAME;
  try {
    return bucketName ? admin.storage().bucket(bucketName) : admin.storage().bucket();
  } catch (err) {
    log.error({ err: err.message }, 'Failed to resolve GCS bucket');
    return null;
  }
}

/**
 * Uploads a local file to GCS.
 */
export async function uploadToGcs(localFilePath, destinationGcsPath, mimeType) {
  const bucket = getGcsBucket();
  if (!bucket) {
    throw new Error('Firebase Admin/GCS Storage is not initialized or credentials are missing.');
  }
  try {
    await bucket.upload(localFilePath, {
      destination: destinationGcsPath,
      metadata: {
        contentType: mimeType,
      },
    });
    log.info({ localFilePath, destinationGcsPath }, 'Uploaded file to GCS successfully');
  } catch (err) {
    log.error({ err: err.message, localFilePath, destinationGcsPath }, 'GCS upload failed');
    throw err;
  }
}

/**
 * Generates a signed read URL for a private file in GCS.
 * Falls back to public GCS URL if signing fails (e.g. key issue).
 */
export async function getGcsReadUrl(destinationGcsPath) {
  const bucket = getGcsBucket();
  if (!bucket) return null;
  try {
    const [url] = await bucket.file(destinationGcsPath).getSignedUrl({
      action: 'read',
      expires: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
    });
    return url;
  } catch (err) {
    log.error({ err: err.message, destinationGcsPath }, 'Failed to generate signed GCS URL');
    const bucketName = process.env.GCS_BUCKET_NAME || bucket.name;
    return `https://storage.googleapis.com/${bucketName}/${destinationGcsPath}`;
  }
}
