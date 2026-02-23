/**
 * @fileoverview Utility for converting DICOM study-level attributes to the
 * DICOM JSON model (PS3.18 Annex F).
 *
 * In the DICOM JSON model every attribute is represented as:
 *   "<GGGGEEEE>": { "vr": "<VR>", "Value": [...] }
 *
 * Tags with no value are represented with an empty Value array:
 *   "<GGGGEEEE>": { "vr": "<VR>", "Value": [] }
 *
 * Patient Name (PN) values use a nested object with an "Alphabetic" key:
 *   "00100010": { "vr": "PN", "Value": [{ "Alphabetic": "DOE^JOHN" }] }
 */

/**
 * @typedef {import('./parseDicomAttributes.js').DicomStudyAttributes} DicomStudyAttributes
 */

/**
 * Converts a {@link DicomStudyAttributes} object into a DICOM JSON model
 * object suitable for inclusion in a QIDO-RS GET /studies response array.
 *
 * Tag keys follow the DICOM JSON convention: 8 uppercase hex characters with
 * no separator (e.g. "0020000D" for Study Instance UID).
 *
 * @param {DicomStudyAttributes} attrs - Parsed study-level DICOM attributes
 * @returns {Object} DICOM JSON model object for one study result
 *
 * @example
 * import { toStudyDicomJson } from './lib/toStudyDicomJson.js';
 *
 * const json = toStudyDicomJson({
 *   studyInstanceUID:  '1.2.3.4.5',
 *   studyDate:         '20240101',
 *   studyTime:         '120000',
 *   studyDescription:  'Chest CT',
 *   studyID:           '1',
 *   accessionNumber:   'ACC001',
 *   modalitiesInStudy: ['CT'],
 *   patientName:       'DOE^JOHN',
 *   patientID:         'P001',
 *   patientBirthDate:  '19800101',
 *   patientSex:        'M',
 * });
 *
 * // json['0020000D'] === { vr: 'UI', Value: ['1.2.3.4.5'] }
 * // json['00100010'] === { vr: 'PN', Value: [{ Alphabetic: 'DOE^JOHN' }] }
 * // json['00080061'] === { vr: 'CS', Value: ['CT'] }
 */
export function toStudyDicomJson(attrs) {
    const {
        studyInstanceUID,
        studyDate,
        studyTime,
        studyDescription,
        studyID,
        accessionNumber,
        modalitiesInStudy,
        patientName,
        patientID,
        patientBirthDate,
        patientSex,
    } = attrs;

    return {
        // (0008,0020) StudyDate — DA
        '00080020': scalar('DA', studyDate),

        // (0008,0030) StudyTime — TM
        '00080030': scalar('TM', studyTime),

        // (0008,0050) AccessionNumber — SH
        '00080050': scalar('SH', accessionNumber),

        // (0008,0061) ModalitiesInStudy — CS (multi-valued)
        '00080061': multiValue('CS', modalitiesInStudy),

        // (0008,1030) StudyDescription — LO
        '00081030': scalar('LO', studyDescription),

        // (0010,0010) PatientName — PN
        '00100010': personName(patientName),

        // (0010,0020) PatientID — LO
        '00100020': scalar('LO', patientID),

        // (0010,0030) PatientBirthDate — DA
        '00100030': scalar('DA', patientBirthDate),

        // (0010,0040) PatientSex — CS
        '00100040': scalar('CS', patientSex),

        // (0020,000D) StudyInstanceUID — UI
        '0020000D': scalar('UI', studyInstanceUID),

        // (0020,0010) StudyID — SH
        '00200010': scalar('SH', studyID),
    };
}

// ── Private helpers ────────────────────────────────────────────────────────────

/**
 * Builds a DICOM JSON attribute object for a single scalar value.
 * An absent (null) value produces an empty Value array per PS3.18 §F.2.2.
 *
 * @param {string}      vr    - DICOM Value Representation (e.g. 'DA', 'UI')
 * @param {string|null} value - The attribute value, or null if absent
 * @returns {{ vr: string, Value: string[] }}
 */
function scalar(vr, value) {
    return {
        vr,
        Value: value !== null && value !== undefined ? [value] : [],
    };
}

/**
 * Builds a DICOM JSON attribute object for a multi-valued attribute.
 * An empty array produces an empty Value array.
 *
 * @param {string}   vr     - DICOM Value Representation (e.g. 'CS')
 * @param {string[]} values - Array of values (may be empty)
 * @returns {{ vr: string, Value: string[] }}
 */
function multiValue(vr, values) {
    return {
        vr,
        Value: Array.isArray(values) && values.length > 0 ? [...values] : [],
    };
}

/**
 * Builds a DICOM JSON attribute object for a PN (Person Name) tag.
 *
 * In the DICOM JSON model a PN value is an object with up to three keys:
 *   Alphabetic, Ideographic, Phonetic
 *
 * The raw DICOM PN string uses `=` to separate the three groups and `^` as
 * a component delimiter within each group. This implementation maps the first
 * (Alphabetic) group only, which covers the vast majority of real-world files.
 *
 * @param {string|null} rawValue - Raw DICOM PN string (e.g. "DOE^JOHN") or null
 * @returns {{ vr: 'PN', Value: Array<{Alphabetic: string}> }}
 */
function personName(rawValue) {
    if (rawValue === null || rawValue === undefined || rawValue.trim() === '') {
        return { vr: 'PN', Value: [] };
    }
    // Take only the Alphabetic component group (before the first '=')
    const alphabetic = rawValue.split('=')[0].trim();
    return {
        vr: 'PN',
        Value: [{ Alphabetic: alphabetic }],
    };
}
