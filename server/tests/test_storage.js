import assert from 'assert';
import path from 'path';
import os from 'os';
import { getUploadsDir, getMulterStoragePath, getGcsBucket } from '../services/storageUtils.js';

async function runTests() {
  console.log('Starting upload storage integration tests...');

  // Save current env to restore later
  const originalType = process.env.UPLOAD_STORAGE_TYPE;
  const originalPath = process.env.PERSISTENT_STORAGE_PATH;

  try {
    // Test 1: Default persistent configuration
    delete process.env.UPLOAD_STORAGE_TYPE;
    delete process.env.PERSISTENT_STORAGE_PATH;

    const defaultDir = getUploadsDir();
    assert.ok(defaultDir.endsWith('uploads'), 'Default uploads directory should end with uploads');
    console.log('✓ Test 1 Passed: Default persistent directory resolved');

    // Test 2: Custom persistent configuration
    process.env.UPLOAD_STORAGE_TYPE = 'persistent';
    process.env.PERSISTENT_STORAGE_PATH = './custom_persistent_uploads';

    const customDir = getUploadsDir();
    assert.strictEqual(customDir, path.resolve('./custom_persistent_uploads'), 'Should resolve custom persistent uploads path');
    console.log('✓ Test 2 Passed: Custom persistent path resolved');

    // Test 3: Cloud configuration temp path
    process.env.UPLOAD_STORAGE_TYPE = 'cloud';
    const tempMulterPath = getMulterStoragePath();
    assert.ok(tempMulterPath.startsWith(os.tmpdir()), 'Multer path for cloud should point to OS tmpdir');
    console.log('✓ Test 3 Passed: Cloud temp directory resolved');

    // Test 4: GCS Bucket fallback check
    const bucket = getGcsBucket();
    // Since firebase-admin is not initialized inside this test runtime, it should return null
    assert.strictEqual(bucket, null, 'GCS Bucket should be null when Firebase SDK is not initialized');
    console.log('✓ Test 4 Passed: GCS Bucket handles uninitialized Firebase SDK gracefully');

  } finally {
    // Restore original env
    if (originalType !== undefined) process.env.UPLOAD_STORAGE_TYPE = originalType;
    else delete process.env.UPLOAD_STORAGE_TYPE;

    if (originalPath !== undefined) process.env.PERSISTENT_STORAGE_PATH = originalPath;
    else delete process.env.PERSISTENT_STORAGE_PATH;
  }

  console.log('All upload storage integration tests passed successfully!');
}

runTests().catch(err => {
  console.error('Test run failed:', err);
  process.exit(1);
});
