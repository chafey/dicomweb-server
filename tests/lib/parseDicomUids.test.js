/**
 * @fileoverview Unit tests for parseDicomUids.
 *
 * Builds minimal synthetic DICOM P10 buffers in-process so no fixture files
 * are required. A DICOM P10 file has the following structure:
 *
 *   Bytes 0–127  : 128-byte preamble (all zeros)
 *   Bytes 128–131: "DICM" magic prefix
 *   Bytes 132+   : sequence of data elements in Explicit VR Little Endian
 *
 * Each Explicit VR element:
 *   [group  2 bytes LE]
 *   [element 2 bytes LE]
 *   [VR     2 bytes ASCII]
 *   [length 2 bytes LE]   (for short VRs like UI, UL, etc.)
 *   [value  length bytes]
 */

import { parseDicomUids } from '../../src/lib/parseDicomUids.js';
import { InvalidRequestError } from '../../src/errors.js';

// ── Minimal DICOM P10 builder ─────────────────────────────────────────────────

/**
 * Writes a 16-bit unsigned integer to a buffer at the given offset (little-endian).
 * @param {Buffer} buf
 * @param {number} offset
 * @param {number} value
 */
function writeUInt16LE(buf, offset, value) {
  buf[offset]     = value & 0xff;
  buf[offset + 1] = (value >> 8) & 0xff;
}

/**
 * Encodes one Explicit VR Little Endian data element into a Buffer.
 * Handles short-form VRs (UI, CS, LO, SH, etc.) where the length field
 * is 2 bytes immediately following the VR.
 *
 * @param {number} group   - Tag group   (e.g. 0x0020)
 * @param {number} element - Tag element (e.g. 0x000d)
 * @param {string} vr      - Two-character VR (e.g. 'UI')
 * @param {string} value   - String value to encode (padded to even length)
 * @returns {Buffer}
 */
function encodeElement(group, element, vr, value) {
  // DICOM requires even-length values; UI pads with null, others with space
  const padChar = vr === 'UI' ? '\0' : ' ';
  const paddedValue = value.length % 2 === 0 ? value : value + padChar;
  const valueBytes = Buffer.from(paddedValue, 'ascii');

  const buf = Buffer.alloc(4 + 2 + 2 + valueBytes.length);
  let offset = 0;

  writeUInt16LE(buf, offset, group);   offset += 2;
  writeUInt16LE(buf, offset, element); offset += 2;
  buf[offset]     = vr.charCodeAt(0);
  buf[offset + 1] = vr.charCodeAt(1);
  offset += 2;
  writeUInt16LE(buf, offset, valueBytes.length); offset += 2;
  valueBytes.copy(buf, offset);

  return buf;
}

/**
 * Builds a minimal but structurally valid DICOM P10 buffer containing the
 * four UID tags required by parseDicomUids.
 *
 * @param {Object} [overrides]
 * @param {string} [overrides.studyInstanceUID]
 * @param {string} [overrides.seriesInstanceUID]
 * @param {string} [overrides.sopInstanceUID]
 * @param {string} [overrides.sopClassUID]
 * @param {string[]} [overrides.omit] - tag names to leave out of the buffer
 * @returns {Buffer}
 */
function buildDicomBuffer({
  studyInstanceUID  = '1.2.3.4.5',
  seriesInstanceUID = '1.2.3.4.5.1',
  sopInstanceUID    = '1.2.3.4.5.1.1',
  sopClassUID       = '1.2.840.10008.5.1.4.1.1.2',
  omit              = [],
} = {}) {
  const preamble = Buffer.alloc(128, 0);
  const magic    = Buffer.from('DICM', 'ascii');

  const elements = [];

  // Tags must appear in ascending (group, element) order
  // (0002,0001) File Meta Information Version — required by dicom-parser
  // OB VR uses long form: group(2)+elem(2)+VR(2)+reserved(2)+length(4)+value
  const metaVersionEl = (() => {
    const b = Buffer.alloc(14);
    writeUInt16LE(b, 0, 0x0002);
    writeUInt16LE(b, 2, 0x0001);
    b[4] = 79; b[5] = 66; // VR = 'OB'
    writeUInt16LE(b, 6, 0); // reserved
    b[8] = 2; b[9] = 0; b[10] = 0; b[11] = 0; // length = 2 (4 bytes LE)
    b[12] = 0x00; b[13] = 0x01; // value
    return b;
  })();
  elements.push(metaVersionEl);

  // (0002,0002) Media Storage SOP Class UID
  if (!omit.includes('sopClassUID')) {
    elements.push(encodeElement(0x0002, 0x0002, 'UI', sopClassUID));
  }

  // (0002,0003) Media Storage SOP Instance UID
  if (!omit.includes('sopInstanceUID')) {
    elements.push(encodeElement(0x0002, 0x0003, 'UI', sopInstanceUID));
  }

  // (0002,0010) Transfer Syntax UID (Explicit VR Little Endian)
  elements.push(encodeElement(0x0002, 0x0010, 'UI', '1.2.840.10008.1.2.1'));

  // Calculate File Meta Information Group Length (0002,0000)
  const metaBodyLength = elements.reduce((sum, el) => sum + el.length, 0);
  const metaLengthEl = (() => {
    const b = Buffer.alloc(12);
    writeUInt16LE(b, 0, 0x0002);
    writeUInt16LE(b, 2, 0x0000);
    b[4] = 85; b[5] = 76; // VR = 'UL'
    writeUInt16LE(b, 6, 4);
    b[8]  =  metaBodyLength        & 0xff;
    b[9]  = (metaBodyLength >>  8) & 0xff;
    b[10] = (metaBodyLength >> 16) & 0xff;
    b[11] = (metaBodyLength >> 24) & 0xff;
    return b;
  })();

  // Dataset elements (must be sorted by tag)
  // (0008,0016) SOP Class UID
  if (!omit.includes('sopClassUID')) {
    elements.push(encodeElement(0x0008, 0x0016, 'UI', sopClassUID));
  }

  // (0008,0018) SOP Instance UID
  if (!omit.includes('sopInstanceUID')) {
    elements.push(encodeElement(0x0008, 0x0018, 'UI', sopInstanceUID));
  }

  // (0020,000D) Study Instance UID
  if (!omit.includes('studyInstanceUID')) {
    elements.push(encodeElement(0x0020, 0x000d, 'UI', studyInstanceUID));
  }

  // (0020,000E) Series Instance UID
  if (!omit.includes('seriesInstanceUID')) {
    elements.push(encodeElement(0x0020, 0x000e, 'UI', seriesInstanceUID));
  }

  return Buffer.concat([preamble, magic, metaLengthEl, ...elements]);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('parseDicomUids', () => {

  // ── Happy path ──────────────────────────────────────────────────────────────

  describe('with a valid DICOM P10 buffer', () => {
    const STUDY  = '1.2.840.10008.5.1.4.1.1.2.10';
    const SERIES = '1.2.840.10008.5.1.4.1.1.2.10.1';
    const SOP    = '1.2.840.10008.5.1.4.1.1.2.10.1.1';
    const CLASS  = '1.2.840.10008.5.1.4.1.1.2';

    let result;

    beforeEach(() => {
      const buffer = buildDicomBuffer({
        studyInstanceUID:  STUDY,
        seriesInstanceUID: SERIES,
        sopInstanceUID:    SOP,
        sopClassUID:       CLASS,
      });
      result = parseDicomUids(buffer);
    });

    test('returns the correct studyInstanceUID', () => {
      expect(result.studyInstanceUID).toBe(STUDY);
    });

    test('returns the correct seriesInstanceUID', () => {
      expect(result.seriesInstanceUID).toBe(SERIES);
    });

    test('returns the correct sopInstanceUID', () => {
      expect(result.sopInstanceUID).toBe(SOP);
    });

    test('returns the correct sopClassUID', () => {
      expect(result.sopClassUID).toBe(CLASS);
    });

    test('return value is a plain object with exactly four UID properties', () => {
      const keys = Object.keys(result).sort();
      expect(keys).toEqual([
        'seriesInstanceUID',
        'sopClassUID',
        'sopInstanceUID',
        'studyInstanceUID',
      ]);
    });
  });

  // ── UID trimming ────────────────────────────────────────────────────────────

  test('trims trailing whitespace / null padding from returned UIDs', () => {
    // buildDicomBuffer pads odd-length UIDs with a null byte; parseDicomUids
    // must return clean strings regardless.
    const buffer = buildDicomBuffer({ studyInstanceUID: '1.2.3' }); // odd length → padded
    const { studyInstanceUID } = parseDicomUids(buffer);
    expect(studyInstanceUID).toBe('1.2.3');
    expect(studyInstanceUID).not.toMatch(/\0/);
  });

  // ── Invalid input ───────────────────────────────────────────────────────────

  describe('with a non-DICOM buffer', () => {
    test('throws InvalidRequestError', () => {
      const garbage = Buffer.from('this is not dicom data at all !!');
      expect(() => parseDicomUids(garbage)).toThrow(InvalidRequestError);
    });

    test('error message mentions "DICOM P10"', () => {
      const garbage = Buffer.from('not dicom');
      expect(() => parseDicomUids(garbage)).toThrow(/DICOM P10/i);
    });
  });

  describe('with an empty buffer', () => {
    test('throws InvalidRequestError', () => {
      expect(() => parseDicomUids(Buffer.alloc(0))).toThrow(InvalidRequestError);
    });
  });

  // ── Missing required tags ───────────────────────────────────────────────────

  describe('when studyInstanceUID tag is missing', () => {
    test('throws InvalidRequestError', () => {
      const buffer = buildDicomBuffer({ omit: ['studyInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(InvalidRequestError);
    });

    test('error message names the missing tag', () => {
      const buffer = buildDicomBuffer({ omit: ['studyInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(/StudyInstanceUID/i);
    });
  });

  describe('when seriesInstanceUID tag is missing', () => {
    test('throws InvalidRequestError', () => {
      const buffer = buildDicomBuffer({ omit: ['seriesInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(InvalidRequestError);
    });

    test('error message names the missing tag', () => {
      const buffer = buildDicomBuffer({ omit: ['seriesInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(/SeriesInstanceUID/i);
    });
  });

  describe('when sopInstanceUID tag is missing', () => {
    test('throws InvalidRequestError', () => {
      const buffer = buildDicomBuffer({ omit: ['sopInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(InvalidRequestError);
    });

    test('error message names the missing tag', () => {
      const buffer = buildDicomBuffer({ omit: ['sopInstanceUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(/SOPInstanceUID/i);
    });
  });

  describe('when sopClassUID tag is missing', () => {
    test('throws InvalidRequestError', () => {
      const buffer = buildDicomBuffer({ omit: ['sopClassUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(InvalidRequestError);
    });

    test('error message names the missing tag', () => {
      const buffer = buildDicomBuffer({ omit: ['sopClassUID'] });
      expect(() => parseDicomUids(buffer)).toThrow(/SOPClassUID/i);
    });
  });

  describe('when multiple required tags are missing', () => {
    test('throws InvalidRequestError listing all missing tags', () => {
      const buffer = buildDicomBuffer({
        omit: ['studyInstanceUID', 'seriesInstanceUID'],
      });
      let message;
      try {
        parseDicomUids(buffer);
      } catch (err) {
        message = err.message;
      }
      expect(message).toMatch(/StudyInstanceUID/i);
      expect(message).toMatch(/SeriesInstanceUID/i);
    });
  });
});
