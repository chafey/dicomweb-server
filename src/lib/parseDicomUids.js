/**
 * @fileoverview Utility for extracting DICOM UIDs from a DICOM P10 Buffer.
 * Uses dicom-parser to read tag values from raw DICOM bytes.
 */

import dicomParser from 'dicom-parser';
import { InvalidRequestError } from '../errors.js';

/**
 * @typedef {Object} DicomUids
 * @property {string} studyInstanceUID  - Study Instance UID  (0020,000D)
 * @property {string} seriesInstanceUID - Series Instance UID (0020,000E)
 * @property {string} sopInstanceUID    - SOP Instance UID    (0008,0018)
 * @property {string} sopClassUID       - SOP Class UID       (0008,0016)
 */

/**
 * Parses a DICOM P10 Buffer and extracts the four core UIDs required for
 * storage and routing.
 *
 * Tag-to-key mapping used by dicom-parser:
 *   (0008,0016) → 'x00080016'  SOP Class UID
 *   (0008,0018) → 'x00080018'  SOP Instance UID
 *   (0020,000D) → 'x0020000d'  Study Instance UID
 *   (0020,000E) → 'x0020000e'  Series Instance UID
 *
 * @param {Buffer} buffer - Raw DICOM P10 bytes
 * @returns {DicomUids} Extracted UIDs
 * @throws {InvalidRequestError} If the buffer is not valid DICOM P10
 * @throws {InvalidRequestError} If any required UID tag is absent or empty
 *
 * @example
 * import { parseDicomUids } from './lib/parseDicomUids.js';
 *
 * const buffer = fs.readFileSync('instance.dcm');
 * const { studyInstanceUID, seriesInstanceUID, sopInstanceUID } = parseDicomUids(buffer);
 */
export function parseDicomUids(buffer) {
  let dataSet;

  try {
    // dicom-parser requires a Uint8Array; Buffer is a subclass so this is safe
    dataSet = dicomParser.parseDicom(buffer);
  } catch (err) {
    throw new InvalidRequestError(`Not a valid DICOM P10 file: ${err.message}`);
  }

  const studyInstanceUID  = dataSet.string('x0020000d');
  const seriesInstanceUID = dataSet.string('x0020000e');
  const sopInstanceUID    = dataSet.string('x00080018');
  const sopClassUID       = dataSet.string('x00080016');

  const missing = [];
  if (!studyInstanceUID)  missing.push('StudyInstanceUID (0020,000D)');
  if (!seriesInstanceUID) missing.push('SeriesInstanceUID (0020,000E)');
  if (!sopInstanceUID)    missing.push('SOPInstanceUID (0008,0018)');
  if (!sopClassUID)       missing.push('SOPClassUID (0008,0016)');

  if (missing.length > 0) {
    throw new InvalidRequestError(
      `DICOM file is missing required UID tags: ${missing.join(', ')}`
    );
  }

  return {
    studyInstanceUID:  studyInstanceUID.trim(),
    seriesInstanceUID: seriesInstanceUID.trim(),
    sopInstanceUID:    sopInstanceUID.trim(),
    sopClassUID:       sopClassUID.trim(),
  };
}
