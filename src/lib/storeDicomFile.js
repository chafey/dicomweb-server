/**
 * @fileoverview Utility for persisting a DICOM P10 file to disk.
 * Builds a deterministic storage path from the DICOM UIDs and writes the
 * raw bytes under the configured dicomRootFolder.
 */

import fs from 'fs';
import path from 'path';
import { dicomRootFolder } from '../config.js';

/**
 * @typedef {Object} StoreDicomFileResult
 * @property {string} filePath - Absolute path where the DICOM file was written
 */

/**
 * Writes a DICOM P10 buffer to disk at:
 *   {dicomRootFolder}/{studyInstanceUID}/{seriesInstanceUID}/{sopInstanceUID}
 *
 * Intermediate directories are created automatically if they do not exist.
 *
 * @param {Buffer} buffer - Raw DICOM P10 bytes to persist
 * @param {Object} uids
 * @param {string} uids.studyInstanceUID  - Study Instance UID  (0020,000D)
 * @param {string} uids.seriesInstanceUID - Series Instance UID (0020,000E)
 * @param {string} uids.sopInstanceUID    - SOP Instance UID   (0008,0018)
 * @returns {Promise<StoreDicomFileResult>}
 * @throws {Error} If the directory cannot be created or the file cannot be written
 *
 * @example
 * const { filePath } = await storeDicomFile(buffer, {
 *   studyInstanceUID:  '1.2.3',
 *   seriesInstanceUID: '1.2.3.1',
 *   sopInstanceUID:    '1.2.3.1.1'
 * });
 * console.log('Stored at', filePath);
 */
export async function storeDicomFile(buffer, { studyInstanceUID, seriesInstanceUID, sopInstanceUID }) {
  const dir = path.join(dicomRootFolder, studyInstanceUID, seriesInstanceUID);
  const filePath = path.join(dir, sopInstanceUID);

  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(filePath, buffer);

  return { filePath };
}
