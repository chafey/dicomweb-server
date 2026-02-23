/**
 * @fileoverview Utility for extracting QIDO-RS study-level DICOM attributes
 * from a DICOM P10 Buffer.
 *
 * Extracts the 11 standard study-level attributes required for QIDO-RS
 * GET /studies responses. Pixel data and bulk data tags are never read.
 */

import dicomParser from 'dicom-parser';
import { InvalidRequestError } from '../errors.js';

/**
 * @typedef {Object} DicomStudyAttributes
 * @property {string}      studyInstanceUID  - (0020,000D) Study Instance UID
 * @property {string|null} studyDate         - (0008,0020) Study Date (YYYYMMDD)
 * @property {string|null} studyTime         - (0008,0030) Study Time (HHMMSS.FFFFFF)
 * @property {string|null} studyDescription  - (0008,1030) Study Description
 * @property {string|null} studyID           - (0020,0010) Study ID
 * @property {string|null} accessionNumber   - (0008,0050) Accession Number
 * @property {string[]}    modalitiesInStudy - (0008,0061) Modalities In Study
 * @property {string|null} patientName       - (0010,0010) Patient Name (raw DICOM format, e.g. "DOE^JOHN")
 * @property {string|null} patientID         - (0010,0020) Patient ID
 * @property {string|null} patientBirthDate  - (0010,0030) Patient Birth Date (YYYYMMDD)
 * @property {string|null} patientSex        - (0010,0040) Patient Sex
 */

/**
 * Tag-to-key mapping for dicom-parser string() lookups.
 * dicom-parser uses lowercase hex keys prefixed with 'x'.
 *
 * @private
 */
const TAGS = {
    studyInstanceUID:  'x0020000d', // (0020,000D) UI
    studyDate:         'x00080020', // (0008,0020) DA
    studyTime:         'x00080030', // (0008,0030) TM
    studyDescription:  'x00081030', // (0008,1030) LO
    studyID:           'x00200010', // (0020,0010) SH
    accessionNumber:   'x00080050', // (0008,0050) SH
    modalitiesInStudy: 'x00080061', // (0008,0061) CS (may be multi-valued)
    patientName:       'x00100010', // (0010,0010) PN
    patientID:         'x00100020', // (0010,0020) LO
    patientBirthDate:  'x00100030', // (0010,0030) DA
    patientSex:        'x00100040', // (0010,0040) CS
};

/**
 * Parses a DICOM P10 Buffer and extracts the 11 study-level attributes used
 * by QIDO-RS GET /studies responses.
 *
 * Optional attributes (everything except studyInstanceUID) are returned as
 * `null` when absent from the file rather than throwing, because many DICOM
 * files legitimately omit optional study-level tags.
 *
 * ModalitiesInStudy is a multi-valued CS tag. The raw DICOM string uses
 * backslash as a value delimiter (e.g. "CT\MR"). This function splits on `\`
 * and returns a (possibly empty) string array.
 *
 * @param {Buffer} buffer - Raw DICOM P10 bytes
 * @returns {DicomStudyAttributes} Extracted study-level attributes
 * @throws {InvalidRequestError} If the buffer is not a valid DICOM P10 file
 * @throws {InvalidRequestError} If StudyInstanceUID (0020,000D) is absent —
 *   it is the primary key for a study and must be present
 *
 * @example
 * import { parseDicomAttributes } from './lib/parseDicomAttributes.js';
 *
 * const buffer = fs.readFileSync('instance.dcm');
 * const attrs = parseDicomAttributes(buffer);
 * console.log(attrs.studyInstanceUID); // '1.2.840.10008.5.1.4.1.1.2.1'
 * console.log(attrs.patientName);      // 'DOE^JOHN'
 * console.log(attrs.modalitiesInStudy); // ['CT']
 */
export function parseDicomAttributes(buffer) {
    let dataSet;

    try {
        dataSet = dicomParser.parseDicom(buffer);
    } catch (err) {
        throw new InvalidRequestError(
            `Not a valid DICOM P10 file: ${err.message}`,
        );
    }

    // ── StudyInstanceUID is mandatory ─────────────────────────────────────────
    const studyInstanceUID = readString(dataSet, TAGS.studyInstanceUID);
    if (!studyInstanceUID) {
        throw new InvalidRequestError(
            'DICOM file is missing required tag StudyInstanceUID (0020,000D)',
        );
    }

    // ── ModalitiesInStudy — multi-valued CS tag ───────────────────────────────
    // dicom-parser returns the raw backslash-delimited string for CS tags;
    // split it into an array, filtering out any empty strings from trailing
    // delimiters.
    const modalitiesRaw = readString(dataSet, TAGS.modalitiesInStudy);
    const modalitiesInStudy = modalitiesRaw
        ? modalitiesRaw.split('\\').map((m) => m.trim()).filter(Boolean)
        : [];

    return {
        studyInstanceUID:  studyInstanceUID.trim(),
        studyDate:         readString(dataSet, TAGS.studyDate),
        studyTime:         readString(dataSet, TAGS.studyTime),
        studyDescription:  readString(dataSet, TAGS.studyDescription),
        studyID:           readString(dataSet, TAGS.studyID),
        accessionNumber:   readString(dataSet, TAGS.accessionNumber),
        modalitiesInStudy,
        patientName:       readString(dataSet, TAGS.patientName),
        patientID:         readString(dataSet, TAGS.patientID),
        patientBirthDate:  readString(dataSet, TAGS.patientBirthDate),
        patientSex:        readString(dataSet, TAGS.patientSex),
    };
}

/**
 * Safely reads a string value from a dicom-parser DataSet.
 * Returns the trimmed string, or `null` if the tag is absent or empty.
 *
 * @param {Object} dataSet   - dicom-parser DataSet instance
 * @param {string} tagKey    - dicom-parser tag key (e.g. 'x00080020')
 * @returns {string|null}
 */
function readString(dataSet, tagKey) {
    try {
        const value = dataSet.string(tagKey);
        if (value === undefined || value === null) return null;
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
    } catch {
        return null;
    }
}
