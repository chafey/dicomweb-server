/**
 * @fileoverview Unit tests for storeDicomFile.
 * Verifies that DICOM files are written to the correct path under dicomRootFolder
 * and that intermediate directories are created automatically.
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { storeDicomFile } from '../../src/lib/storeDicomFile.js';
import { dicomRootFolder } from '../../src/config.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────

const STUDY_UID  = '1.2.840.10008.5.1.4.1.1.2.1';
const SERIES_UID = '1.2.840.10008.5.1.4.1.1.2.2';
const SOP_UID    = '1.2.840.10008.5.1.4.1.1.2.3';

const SAMPLE_BUFFER = Buffer.from('fake-dicom-bytes');

const UIDS = {
  studyInstanceUID:  STUDY_UID,
  seriesInstanceUID: SERIES_UID,
  sopInstanceUID:    SOP_UID,
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Returns the expected absolute path for a given set of UIDs under dicomRootFolder.
 */
function expectedPath(studyUID, seriesUID, sopUID) {
  return path.join(dicomRootFolder, studyUID, seriesUID, sopUID);
}

/**
 * Removes a file if it exists; does not throw if absent.
 */
async function removeIfExists(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // ignore ENOENT
  }
}

/**
 * Removes a directory tree if it exists; does not throw if absent.
 */
async function rmdirIfExists(dirPath) {
  try {
    await fs.promises.rm(dirPath, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('storeDicomFile', () => {
  afterEach(async () => {
    // Clean up any files written during tests
    await rmdirIfExists(path.join(dicomRootFolder, STUDY_UID));
  });

  describe('return value', () => {
    test('returns an object with a filePath property', async () => {
      const result = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(result).toHaveProperty('filePath');
    });

    test('returned filePath is a string', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(typeof filePath).toBe('string');
    });

    test('returned filePath matches the expected path', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(filePath).toBe(expectedPath(STUDY_UID, SERIES_UID, SOP_UID));
    });

    test('returned filePath is an absolute path', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(path.isAbsolute(filePath)).toBe(true);
    });
  });

  describe('path construction', () => {
    test('path contains the studyInstanceUID segment', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(filePath).toContain(STUDY_UID);
    });

    test('path contains the seriesInstanceUID segment', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(filePath).toContain(SERIES_UID);
    });

    test('path ends with the sopInstanceUID', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      expect(path.basename(filePath)).toBe(SOP_UID);
    });

    test('path structure is dicomRootFolder/study/series/sop', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      const relative = path.relative(dicomRootFolder, filePath);
      const segments = relative.split(path.sep);
      expect(segments).toHaveLength(3);
      expect(segments[0]).toBe(STUDY_UID);
      expect(segments[1]).toBe(SERIES_UID);
      expect(segments[2]).toBe(SOP_UID);
    });
  });

  describe('directory creation', () => {
    test('creates the study directory if it does not exist', async () => {
      await storeDicomFile(SAMPLE_BUFFER, UIDS);
      const studyDir = path.join(dicomRootFolder, STUDY_UID);
      const stat = await fs.promises.stat(studyDir);
      expect(stat.isDirectory()).toBe(true);
    });

    test('creates the series directory if it does not exist', async () => {
      await storeDicomFile(SAMPLE_BUFFER, UIDS);
      const seriesDir = path.join(dicomRootFolder, STUDY_UID, SERIES_UID);
      const stat = await fs.promises.stat(seriesDir);
      expect(stat.isDirectory()).toBe(true);
    });

    test('does not throw if the directory already exists', async () => {
      // Pre-create the directory
      const dir = path.join(dicomRootFolder, STUDY_UID, SERIES_UID);
      await fs.promises.mkdir(dir, { recursive: true });

      await expect(storeDicomFile(SAMPLE_BUFFER, UIDS)).resolves.not.toThrow();
    });
  });

  describe('file contents', () => {
    test('writes the exact buffer bytes to disk', async () => {
      const buffer = Buffer.from('test-dicom-content-12345');
      const { filePath } = await storeDicomFile(buffer, UIDS);
      const written = await fs.promises.readFile(filePath);
      expect(written).toEqual(buffer);
    });

    test('file exists on disk after store', async () => {
      const { filePath } = await storeDicomFile(SAMPLE_BUFFER, UIDS);
      const stat = await fs.promises.stat(filePath);
      expect(stat.isFile()).toBe(true);
    });

    test('file size matches buffer length', async () => {
      const buffer = Buffer.from('exactly-32-bytes-of-fake-content');
      const { filePath } = await storeDicomFile(buffer, UIDS);
      const stat = await fs.promises.stat(filePath);
      expect(stat.size).toBe(buffer.length);
    });

    test('overwrites an existing file at the same path', async () => {
      const first  = Buffer.from('first-version');
      const second = Buffer.from('second-version');

      await storeDicomFile(first, UIDS);
      const { filePath } = await storeDicomFile(second, UIDS);

      const written = await fs.promises.readFile(filePath);
      expect(written).toEqual(second);
    });

    test('stores a binary buffer correctly', async () => {
      const binary = Buffer.from([0x00, 0x01, 0xff, 0xfe, 0xd9, 0x00]);
      const { filePath } = await storeDicomFile(binary, UIDS);
      const written = await fs.promises.readFile(filePath);
      expect(written).toEqual(binary);
    });
  });

  describe('multiple instances', () => {
    test('stores two instances with different SOP UIDs independently', async () => {
      const buffer1 = Buffer.from('dicom-instance-1');
      const buffer2 = Buffer.from('dicom-instance-2');

      const uids1 = { ...UIDS, sopInstanceUID: 'sop-uid-1' };
      const uids2 = { ...UIDS, sopInstanceUID: 'sop-uid-2' };

      const { filePath: fp1 } = await storeDicomFile(buffer1, uids1);
      const { filePath: fp2 } = await storeDicomFile(buffer2, uids2);

      expect(fp1).not.toBe(fp2);
      expect(await fs.promises.readFile(fp1)).toEqual(buffer1);
      expect(await fs.promises.readFile(fp2)).toEqual(buffer2);
    });

    test('stores instances across different series in separate directories', async () => {
      const uids1 = { ...UIDS, seriesInstanceUID: 'series-a', sopInstanceUID: 'sop-a' };
      const uids2 = { ...UIDS, seriesInstanceUID: 'series-b', sopInstanceUID: 'sop-b' };

      const { filePath: fp1 } = await storeDicomFile(SAMPLE_BUFFER, uids1);
      const { filePath: fp2 } = await storeDicomFile(SAMPLE_BUFFER, uids2);

      expect(path.dirname(fp1)).not.toBe(path.dirname(fp2));
    });
  });
});
