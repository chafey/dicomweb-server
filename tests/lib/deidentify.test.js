/**
 * @fileoverview Unit tests for DICOM de-identification engine and UID remapper.
 */

import dicomParser from "dicom-parser";
import { deidentify, PHI_TAGS, UID_TAGS, PROFILES } from "../../src/lib/deidentify.js";
import { createUidRemapper } from "../../src/lib/uidRemapper.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

function writeUInt16LE(buf, offset, value) {
    buf[offset] = value & 0xff;
    buf[offset + 1] = (value >> 8) & 0xff;
}

function encodeElement(group, element, vr, value) {
    const padChar = vr === "UI" ? "\0" : " ";
    const paddedValue = value.length % 2 === 0 ? value : value + padChar;
    const valueBytes = Buffer.from(paddedValue, "ascii");
    const buf = Buffer.alloc(4 + 2 + 2 + valueBytes.length);
    let offset = 0;
    writeUInt16LE(buf, offset, group);
    offset += 2;
    writeUInt16LE(buf, offset, element);
    offset += 2;
    buf[offset] = vr.charCodeAt(0);
    buf[offset + 1] = vr.charCodeAt(1);
    offset += 2;
    writeUInt16LE(buf, offset, valueBytes.length);
    offset += 2;
    valueBytes.copy(buf, offset);
    return buf;
}

/**
 * Builds a DICOM P10 buffer with PHI tags for testing de-identification.
 * Tags are in ascending order as required by DICOM.
 */
function buildDicomBufferWithPhi({
    studyInstanceUID = "1.2.3.4.5",
    seriesInstanceUID = "1.2.3.4.5.1",
    sopInstanceUID = "1.2.3.4.5.1.1",
    sopClassUID = "1.2.840.10008.5.1.4.1.1.2",
    patientName = "DOE^JOHN",
    patientID = "PAT001",
    patientBirthDate = "19800101",
    patientSex = "M",
    studyDate = "20240101",
    studyTime = "120000",
    seriesDate = "20240101",
    seriesTime = "120100",
    accessionNumber = "ACC123",
    institutionName = "HOSPITAL ABC",
    institutionAddress = "123 MAIN ST",
    referringPhysician = "DR^SMITH",
    performingPhysician = "DR^JONES",
    departmentName = "RADIOLOGY",
    studyDescription = "CHEST CT",
} = {}) {
    const preamble = Buffer.alloc(128, 0);
    const magic = Buffer.from("DICM", "ascii");

    // OB VR uses long form: group(2)+elem(2)+VR(2)+reserved(2)+length(4)+value
    const metaVersionEl = (() => {
        const b = Buffer.alloc(14);
        writeUInt16LE(b, 0, 0x0002);
        writeUInt16LE(b, 2, 0x0001);
        b[4] = 79;
        b[5] = 66; // VR = 'OB'
        writeUInt16LE(b, 6, 0); // reserved
        b[8] = 2; b[9] = 0; b[10] = 0; b[11] = 0; // length = 2 (4 bytes LE)
        b[12] = 0x00; b[13] = 0x01; // value
        return b;
    })();

    const bodyElements = [
        metaVersionEl,
        encodeElement(0x0002, 0x0002, "UI", sopClassUID),
        encodeElement(0x0002, 0x0003, "UI", sopInstanceUID),
        encodeElement(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
    ];

    const metaBodyLength = bodyElements.reduce((sum, el) => sum + el.length, 0);
    const metaLengthEl = (() => {
        const b = Buffer.alloc(12);
        writeUInt16LE(b, 0, 0x0002);
        writeUInt16LE(b, 2, 0x0000);
        b[4] = 85;
        b[5] = 76; // VR = 'UL'
        writeUInt16LE(b, 6, 4);
        b[8] = metaBodyLength & 0xff;
        b[9] = (metaBodyLength >> 8) & 0xff;
        b[10] = (metaBodyLength >> 16) & 0xff;
        b[11] = (metaBodyLength >> 24) & 0xff;
        return b;
    })();

    // Dataset elements — MUST be in ascending tag order
    const datasetElements = [
        encodeElement(0x0008, 0x0016, "UI", sopClassUID),        // SOP Class UID
        encodeElement(0x0008, 0x0018, "UI", sopInstanceUID),     // SOP Instance UID
        encodeElement(0x0008, 0x0020, "DA", studyDate),          // Study Date
        encodeElement(0x0008, 0x0021, "DA", seriesDate),         // Series Date
        encodeElement(0x0008, 0x0030, "TM", studyTime),          // Study Time
        encodeElement(0x0008, 0x0031, "TM", seriesTime),         // Series Time
        encodeElement(0x0008, 0x0050, "SH", accessionNumber),    // Accession Number
        encodeElement(0x0008, 0x0080, "LO", institutionName),    // Institution Name
        encodeElement(0x0008, 0x0081, "ST", institutionAddress),  // Institution Address
        encodeElement(0x0008, 0x0090, "PN", referringPhysician), // Referring Physician
        encodeElement(0x0008, 0x1030, "LO", studyDescription),   // Study Description
        encodeElement(0x0008, 0x1040, "LO", departmentName),     // Institutional Dept
        encodeElement(0x0008, 0x1050, "PN", performingPhysician),// Performing Physician
        encodeElement(0x0010, 0x0010, "PN", patientName),        // Patient Name
        encodeElement(0x0010, 0x0020, "LO", patientID),          // Patient ID
        encodeElement(0x0010, 0x0030, "DA", patientBirthDate),   // Patient Birth Date
        encodeElement(0x0010, 0x0040, "CS", patientSex),         // Patient Sex
        encodeElement(0x0020, 0x000d, "UI", studyInstanceUID),   // Study Instance UID
        encodeElement(0x0020, 0x000e, "UI", seriesInstanceUID),  // Series Instance UID
    ];

    return Buffer.concat([
        preamble,
        magic,
        metaLengthEl,
        ...bodyElements,
        ...datasetElements,
    ]);
}

// ── UID Remapper tests ───────────────────────────────────────────────────────

describe("createUidRemapper", () => {
    test("returns consistent UID for same input", () => {
        const remapper = createUidRemapper();
        const uid1 = remapper.remap("1.2.3");
        const uid2 = remapper.remap("1.2.3");
        expect(uid1).toBe(uid2);
    });

    test("returns different UIDs for different inputs", () => {
        const remapper = createUidRemapper();
        const uid1 = remapper.remap("1.2.3");
        const uid2 = remapper.remap("1.2.4");
        expect(uid1).not.toBe(uid2);
    });

    test("generated UIDs start with 2.25.", () => {
        const remapper = createUidRemapper();
        const uid = remapper.remap("1.2.3");
        expect(uid.startsWith("2.25.")).toBe(true);
    });

    test("generated UIDs are at most 64 characters", () => {
        const remapper = createUidRemapper();
        const uid = remapper.remap("1.2.3.4.5.6.7.8.9.10.11.12.13.14.15");
        expect(uid.length).toBeLessThanOrEqual(64);
    });

    test("getMappings returns current mappings", () => {
        const remapper = createUidRemapper();
        remapper.remap("1.2.3");
        remapper.remap("4.5.6");
        const mappings = remapper.getMappings();
        expect(mappings.size).toBe(2);
        expect(mappings.has("1.2.3")).toBe(true);
        expect(mappings.has("4.5.6")).toBe(true);
    });

    test("clear resets all mappings", () => {
        const remapper = createUidRemapper();
        const uid1 = remapper.remap("1.2.3");
        remapper.clear();
        const uid2 = remapper.remap("1.2.3");
        expect(uid1).not.toBe(uid2);
        expect(remapper.getMappings().size).toBe(1);
    });

    test("supports custom root", () => {
        const remapper = createUidRemapper({ root: "1.3.6.1.4." });
        const uid = remapper.remap("1.2.3");
        expect(uid.startsWith("1.3.6.1.4.")).toBe(true);
    });
});

// ── De-identification tests ──────────────────────────────────────────────────

describe("deidentify — basic profile", () => {
    test("blanks patient name", () => {
        const buf = buildDicomBufferWithPhi({ patientName: "DOE^JOHN" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00100010");
        expect(value.trim()).toBe("");
    });

    test("blanks patient ID", () => {
        const buf = buildDicomBufferWithPhi({ patientID: "PAT001" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00100020");
        expect(value.trim()).toBe("");
    });

    test("blanks patient birth date", () => {
        const buf = buildDicomBufferWithPhi({ patientBirthDate: "19800101" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00100030");
        expect(value.trim()).toBe("");
    });

    test("blanks study date", () => {
        const buf = buildDicomBufferWithPhi({ studyDate: "20240101" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00080020");
        expect(value.trim()).toBe("");
    });

    test("blanks institution name", () => {
        const buf = buildDicomBufferWithPhi({ institutionName: "HOSPITAL" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00080080");
        expect(value.trim()).toBe("");
    });

    test("blanks referring physician", () => {
        const buf = buildDicomBufferWithPhi({ referringPhysician: "DR^SMITH" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00080090");
        expect(value.trim()).toBe("");
    });

    test("blanks accession number", () => {
        const buf = buildDicomBufferWithPhi({ accessionNumber: "ACC123" });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const value = ds.string("x00080050");
        expect(value.trim()).toBe("");
    });

    test("does NOT modify original buffer", () => {
        const buf = buildDicomBufferWithPhi({ patientName: "DOE^JOHN" });
        const originalCopy = Buffer.from(buf);
        deidentify(buf, { profile: "basic" });
        expect(buf.equals(originalCopy)).toBe(true);
    });

    test("preserves SOP Class UID (not remapped)", () => {
        const sopClassUID = "1.2.840.10008.5.1.4.1.1.2";
        const buf = buildDicomBufferWithPhi({ sopClassUID });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080016").trim()).toBe(sopClassUID);
    });

    test("output buffer has same length as input", () => {
        const buf = buildDicomBufferWithPhi();
        const result = deidentify(buf, { profile: "basic" });
        expect(result.buffer.length).toBe(buf.length);
    });
});

describe("deidentify — retain-dates profile", () => {
    test("retains study date", () => {
        const buf = buildDicomBufferWithPhi({ studyDate: "20240101" });
        const result = deidentify(buf, { profile: "retain-dates" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080020").trim()).toBe("20240101");
    });

    test("retains patient birth date", () => {
        const buf = buildDicomBufferWithPhi({ patientBirthDate: "19800101" });
        const result = deidentify(buf, { profile: "retain-dates" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00100030").trim()).toBe("19800101");
    });

    test("retains series date", () => {
        const buf = buildDicomBufferWithPhi({ seriesDate: "20240102" });
        const result = deidentify(buf, { profile: "retain-dates" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080021").trim()).toBe("20240102");
    });

    test("still blanks patient name", () => {
        const buf = buildDicomBufferWithPhi({ patientName: "DOE^JOHN" });
        const result = deidentify(buf, { profile: "retain-dates" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00100010").trim()).toBe("");
    });

    test("still blanks institution name", () => {
        const buf = buildDicomBufferWithPhi({ institutionName: "HOSPITAL" });
        const result = deidentify(buf, { profile: "retain-dates" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080080").trim()).toBe("");
    });
});

describe("deidentify — retain-device profile", () => {
    test("retains institution name", () => {
        const buf = buildDicomBufferWithPhi({ institutionName: "HOSPITAL ABC" });
        const result = deidentify(buf, { profile: "retain-device" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080080").trim()).toBe("HOSPITAL ABC");
    });

    test("retains institution address", () => {
        const buf = buildDicomBufferWithPhi({ institutionAddress: "123 MAIN ST" });
        const result = deidentify(buf, { profile: "retain-device" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080081").trim()).toBe("123 MAIN ST");
    });

    test("retains department name", () => {
        const buf = buildDicomBufferWithPhi({ departmentName: "RADIOLOGY" });
        const result = deidentify(buf, { profile: "retain-device" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00081040").trim()).toBe("RADIOLOGY");
    });

    test("still blanks patient name", () => {
        const buf = buildDicomBufferWithPhi({ patientName: "DOE^JOHN" });
        const result = deidentify(buf, { profile: "retain-device" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00100010").trim()).toBe("");
    });

    test("still blanks dates", () => {
        const buf = buildDicomBufferWithPhi({ studyDate: "20240101" });
        const result = deidentify(buf, { profile: "retain-device" });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x00080020").trim()).toBe("");
    });
});

describe("deidentify — UID remapping", () => {
    test("remaps Study Instance UID", () => {
        const originalUID = "1.2.3.4.5";
        const buf = buildDicomBufferWithPhi({ studyInstanceUID: originalUID });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const newUID = ds.string("x0020000d").trim();
        expect(newUID).not.toBe(originalUID);
        expect(newUID.startsWith("2.25.")).toBe(true);
    });

    test("remaps Series Instance UID", () => {
        const originalUID = "1.2.3.4.5.1";
        const buf = buildDicomBufferWithPhi({ seriesInstanceUID: originalUID });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const newUID = ds.string("x0020000e").trim();
        expect(newUID).not.toBe(originalUID);
        expect(newUID.startsWith("2.25.")).toBe(true);
    });

    test("remaps SOP Instance UID", () => {
        const originalUID = "1.2.3.4.5.1.1";
        const buf = buildDicomBufferWithPhi({ sopInstanceUID: originalUID });
        const result = deidentify(buf, { profile: "basic" });
        const ds = dicomParser.parseDicom(result.buffer);
        const newUID = ds.string("x00080018").trim();
        expect(newUID).not.toBe(originalUID);
        expect(newUID.startsWith("2.25.")).toBe(true);
    });

    test("newUids contains remapped UIDs", () => {
        const buf = buildDicomBufferWithPhi();
        const result = deidentify(buf, { profile: "basic" });
        expect(result.newUids).toHaveProperty("StudyInstanceUID");
        expect(result.newUids).toHaveProperty("SeriesInstanceUID");
        expect(result.newUids).toHaveProperty("SOPInstanceUID");
    });

    test("skips UID remapping when remapUids is false", () => {
        const originalUID = "1.2.3.4.5";
        const buf = buildDicomBufferWithPhi({ studyInstanceUID: originalUID });
        const result = deidentify(buf, { profile: "basic", remapUids: false });
        const ds = dicomParser.parseDicom(result.buffer);
        expect(ds.string("x0020000d").trim()).toBe(originalUID);
        expect(result.newUids).toEqual({});
    });

    test("uses external UID remapper for session consistency", () => {
        const remapper = createUidRemapper();
        const buf1 = buildDicomBufferWithPhi({ studyInstanceUID: "1.2.3" });
        const buf2 = buildDicomBufferWithPhi({ studyInstanceUID: "1.2.3" });

        const r1 = deidentify(buf1, { profile: "basic", uidRemapper: remapper });
        const r2 = deidentify(buf2, { profile: "basic", uidRemapper: remapper });

        expect(r1.newUids.StudyInstanceUID).toBe(r2.newUids.StudyInstanceUID);
    });
});

describe("deidentify — audit log", () => {
    test("audit log contains entries for blanked tags", () => {
        const buf = buildDicomBufferWithPhi();
        const result = deidentify(buf, { profile: "basic" });
        const blanked = result.auditLog.filter((e) => e.action === "blanked");
        expect(blanked.length).toBeGreaterThan(0);
        expect(blanked.some((e) => e.name === "PatientName")).toBe(true);
    });

    test("audit log contains entries for remapped UIDs", () => {
        const buf = buildDicomBufferWithPhi();
        const result = deidentify(buf, { profile: "basic" });
        const remapped = result.auditLog.filter((e) => e.action === "remapped");
        expect(remapped.length).toBeGreaterThan(0);
        expect(remapped.some((e) => e.name === "StudyInstanceUID")).toBe(true);
    });

    test("audit log does not include retained tags", () => {
        const buf = buildDicomBufferWithPhi();
        const result = deidentify(buf, { profile: "retain-dates" });
        const blanked = result.auditLog.filter((e) => e.action === "blanked");
        const dateEntries = blanked.filter(
            (e) => e.name === "StudyDate" || e.name === "PatientBirthDate",
        );
        expect(dateEntries.length).toBe(0);
    });
});

describe("deidentify — edge cases", () => {
    test("throws InvalidRequestError for unknown profile", () => {
        const buf = buildDicomBufferWithPhi();
        expect(() => deidentify(buf, { profile: "nonexistent" })).toThrow(
            /Unknown de-identification profile/,
        );
    });

    test("throws InvalidRequestError for invalid DICOM data", () => {
        const garbage = Buffer.from("this is not dicom");
        expect(() => deidentify(garbage)).toThrow(/Not a valid DICOM P10 file/);
    });

    test("handles buffer where PHI tags are not present", () => {
        // Build a minimal buffer with only UIDs (no PHI)
        const preamble = Buffer.alloc(128, 0);
        const magic = Buffer.from("DICM", "ascii");
        // OB VR uses long form: group(2)+elem(2)+VR(2)+reserved(2)+length(4)+value
        const metaVersionEl = (() => {
            const b = Buffer.alloc(14);
            writeUInt16LE(b, 0, 0x0002);
            writeUInt16LE(b, 2, 0x0001);
            b[4] = 79;
            b[5] = 66; // VR = 'OB'
            writeUInt16LE(b, 6, 0); // reserved
            b[8] = 2; b[9] = 0; b[10] = 0; b[11] = 0; // length = 2 (4 bytes LE)
            b[12] = 0x00; b[13] = 0x01; // value
            return b;
        })();
        const bodyElements = [
            metaVersionEl,
            encodeElement(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2"),
            encodeElement(0x0002, 0x0003, "UI", "1.2.3.4.5.1.1"),
            encodeElement(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1"),
        ];
        const metaBodyLength = bodyElements.reduce((sum, el) => sum + el.length, 0);
        const metaLengthEl = (() => {
            const b = Buffer.alloc(12);
            writeUInt16LE(b, 0, 0x0002);
            writeUInt16LE(b, 2, 0x0000);
            b[4] = 85;
            b[5] = 76;
            writeUInt16LE(b, 6, 4);
            b[8] = metaBodyLength & 0xff;
            b[9] = (metaBodyLength >> 8) & 0xff;
            b[10] = (metaBodyLength >> 16) & 0xff;
            b[11] = (metaBodyLength >> 24) & 0xff;
            return b;
        })();
        const datasetElements = [
            encodeElement(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2"),
            encodeElement(0x0008, 0x0018, "UI", "1.2.3.4.5.1.1"),
            encodeElement(0x0020, 0x000d, "UI", "1.2.3.4.5"),
            encodeElement(0x0020, 0x000e, "UI", "1.2.3.4.5.1"),
        ];
        const buf = Buffer.concat([
            preamble, magic, metaLengthEl, ...bodyElements, ...datasetElements,
        ]);

        const result = deidentify(buf, { profile: "basic" });
        // Should succeed without errors; only UIDs remapped
        const blanked = result.auditLog.filter((e) => e.action === "blanked");
        expect(blanked.length).toBe(0);
    });
});

describe("deidentify — exports", () => {
    test("PHI_TAGS is an array with entries", () => {
        expect(Array.isArray(PHI_TAGS)).toBe(true);
        expect(PHI_TAGS.length).toBeGreaterThanOrEqual(15);
    });

    test("UID_TAGS is an array with 4 entries", () => {
        expect(Array.isArray(UID_TAGS)).toBe(true);
        expect(UID_TAGS.length).toBe(4);
    });

    test("PROFILES has basic, retain-dates, retain-device", () => {
        expect(PROFILES).toHaveProperty("basic");
        expect(PROFILES).toHaveProperty("retain-dates");
        expect(PROFILES).toHaveProperty("retain-device");
    });
});
