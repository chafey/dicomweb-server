/**
 * @fileoverview DICOM de-identification engine.
 * Removes or masks Protected Health Information (PHI) from DICOM P10 buffers
 * by direct byte manipulation, conforming to PS3.15 Annex E (Basic Profile).
 *
 * The approach clones the input buffer and overwrites PHI tag values in-place
 * with space (0x20) or null (0x00 for UI VR) characters, preserving the
 * original buffer structure and avoiding offset recalculation.
 */

import dicomParser from "dicom-parser";
import { InvalidRequestError } from "../errors.js";
import { createUidRemapper } from "./uidRemapper.js";

// ── PHI tag definitions ──────────────────────────────────────────────────────

/**
 * Tags containing Protected Health Information, categorized by type.
 * Tag keys use the dicom-parser format: 'x' + GGGGEEEE (lowercase hex).
 */
export const PHI_TAGS = [
    // Patient
    { tag: "x00100010", name: "PatientName", category: "patient" },
    { tag: "x00100020", name: "PatientID", category: "patient" },
    { tag: "x00100040", name: "PatientSex", category: "patient" },

    // Dates
    { tag: "x00100030", name: "PatientBirthDate", category: "dates" },
    { tag: "x00080020", name: "StudyDate", category: "dates" },
    { tag: "x00080030", name: "StudyTime", category: "dates" },
    { tag: "x00080021", name: "SeriesDate", category: "dates" },
    { tag: "x00080031", name: "SeriesTime", category: "dates" },

    // Institution
    { tag: "x00080080", name: "InstitutionName", category: "institution" },
    { tag: "x00080081", name: "InstitutionAddress", category: "institution" },
    { tag: "x00081040", name: "InstitutionalDepartmentName", category: "institution" },

    // Physician
    { tag: "x00080090", name: "ReferringPhysicianName", category: "physician" },
    { tag: "x00081050", name: "PerformingPhysicianName", category: "physician" },

    // Accession
    { tag: "x00080050", name: "AccessionNumber", category: "accession" },
    { tag: "x00081030", name: "StudyDescription", category: "accession" },
];

/**
 * UID tags to remap (NOT including SOP Class UID which identifies object type).
 */
export const UID_TAGS = [
    { tag: "x0020000d", name: "StudyInstanceUID" },
    { tag: "x0020000e", name: "SeriesInstanceUID" },
    { tag: "x00080018", name: "SOPInstanceUID" },
    { tag: "x00020003", name: "MediaStorageSOPInstanceUID" },
];

// ── Profiles ─────────────────────────────────────────────────────────────────

/**
 * De-identification profiles. Each defines which PHI categories to exclude
 * from blanking (i.e. retain).
 */
export const PROFILES = {
    basic: { retain: [] },
    "retain-dates": { retain: ["dates"] },
    "retain-device": { retain: ["institution"] },
};

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Overwrites a region of the buffer with a fill byte.
 * @param {Buffer} buf
 * @param {number} offset - Start position
 * @param {number} length - Number of bytes to overwrite
 * @param {number} fillByte - Byte value (0x20 for space, 0x00 for null)
 */
function blankRegion(buf, offset, length, fillByte) {
    for (let i = 0; i < length; i++) {
        buf[offset + i] = fillByte;
    }
}

/**
 * Writes a new UID value into the buffer at the element's data position.
 * UIDs are padded with null (0x00) to fill the allocated space.
 *
 * @param {Buffer} buf
 * @param {number} offset - Start of value data
 * @param {number} length - Allocated length in bytes
 * @param {string} newUid - Replacement UID (ASCII)
 */
function writeUidValue(buf, offset, length, newUid) {
    // Fill entire region with null first
    blankRegion(buf, offset, length, 0x00);
    // Write new UID bytes
    const uidBytes = Buffer.from(newUid, "ascii");
    const writeLen = Math.min(uidBytes.length, length);
    uidBytes.copy(buf, offset, 0, writeLen);
}

// ── Main de-identification function ──────────────────────────────────────────

/**
 * De-identifies a DICOM P10 buffer by blanking PHI tags and optionally
 * remapping UIDs.
 *
 * @param {Buffer} buffer - Original DICOM P10 bytes (not modified)
 * @param {Object} [options]
 * @param {string} [options.profile='basic'] - De-identification profile name
 * @param {boolean} [options.remapUids=true] - Whether to remap instance UIDs
 * @param {import('./uidRemapper.js').createUidRemapper} [options.uidRemapper] - External remapper for session consistency
 * @returns {{ buffer: Buffer, auditLog: Array<{tag: string, name: string, action: string}>, newUids: Object }}
 * @throws {InvalidRequestError} If the profile is unknown or buffer is not valid DICOM
 */
export function deidentify(buffer, options = {}) {
    const {
        profile: profileName = "basic",
        remapUids = true,
        uidRemapper: externalRemapper,
    } = options;

    // Validate profile
    const profile = PROFILES[profileName];
    if (!profile) {
        throw new InvalidRequestError(
            `Unknown de-identification profile: "${profileName}". Valid profiles: ${Object.keys(PROFILES).join(", ")}`,
        );
    }

    // Parse for element metadata (read-only)
    let dataSet;
    try {
        dataSet = dicomParser.parseDicom(buffer);
    } catch (err) {
        throw new InvalidRequestError(
            `Not a valid DICOM P10 file: ${err.message}`,
        );
    }

    // Clone buffer so the original is untouched
    const out = Buffer.from(buffer);
    const auditLog = [];

    // Determine which categories to retain
    const retainSet = new Set(profile.retain);

    // Blank PHI tags
    for (const { tag, name, category } of PHI_TAGS) {
        if (retainSet.has(category)) continue;

        const element = dataSet.elements[tag];
        if (!element || element.length === 0) continue;

        // UI VR uses null padding, everything else uses spaces
        const vr = element.vr;
        const fillByte = vr === "UI" ? 0x00 : 0x20;
        blankRegion(out, element.dataOffset, element.length, fillByte);

        auditLog.push({ tag, name, action: "blanked" });
    }

    // Remap UIDs
    const newUids = {};
    if (remapUids) {
        const remapper = externalRemapper || createUidRemapper();

        for (const { tag, name } of UID_TAGS) {
            const element = dataSet.elements[tag];
            if (!element || element.length === 0) continue;

            const originalUid = dataSet.string(tag);
            if (!originalUid) continue;

            const newUid = remapper.remap(originalUid.trim());
            writeUidValue(out, element.dataOffset, element.length, newUid);

            newUids[name] = newUid;
            auditLog.push({ tag, name, action: "remapped" });
        }
    }

    return { buffer: out, auditLog, newUids };
}
