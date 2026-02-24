/**
 * @fileoverview Integration tests for the de-identification endpoint and
 * STOW-RS with ?deidentify=true support.
 */

import request from "supertest";
import fs from "fs";
import path from "path";
import dicomParser from "dicom-parser";
import { createApp, MemoryBackend } from "../src/index.js";
import { dicomRootFolder } from "../src/config.js";

// ── App factory ───────────────────────────────────────────────────────────────

const DEIDENTIFY_PREFIX = "/deidentify";
const STOW_PREFIX = "/stow";

function buildApp() {
    return createApp(new MemoryBackend(), {
        deidentifyPrefix: DEIDENTIFY_PREFIX,
        stowPrefix: STOW_PREFIX,
    });
}

// ── Minimal DICOM P10 builder with PHI ───────────────────────────────────────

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

function buildDicomBufferWithPhi({
    studyInstanceUID = "1.2.3.4.5",
    seriesInstanceUID = "1.2.3.4.5.1",
    sopInstanceUID = "1.2.3.4.5.1.1",
    sopClassUID = "1.2.840.10008.5.1.4.1.1.2",
    patientName = "DOE^JOHN",
    patientID = "PAT001",
    patientBirthDate = "19800101",
    accessionNumber = "ACC123",
    institutionName = "HOSPITAL ABC",
    referringPhysician = "DR^SMITH",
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
        b[5] = 76;
        writeUInt16LE(b, 6, 4);
        b[8] = metaBodyLength & 0xff;
        b[9] = (metaBodyLength >> 8) & 0xff;
        b[10] = (metaBodyLength >> 16) & 0xff;
        b[11] = (metaBodyLength >> 24) & 0xff;
        return b;
    })();

    const datasetElements = [
        encodeElement(0x0008, 0x0016, "UI", sopClassUID),
        encodeElement(0x0008, 0x0018, "UI", sopInstanceUID),
        encodeElement(0x0008, 0x0050, "SH", accessionNumber),
        encodeElement(0x0008, 0x0080, "LO", institutionName),
        encodeElement(0x0008, 0x0090, "PN", referringPhysician),
        encodeElement(0x0010, 0x0010, "PN", patientName),
        encodeElement(0x0010, 0x0020, "LO", patientID),
        encodeElement(0x0010, 0x0030, "DA", patientBirthDate),
        encodeElement(0x0020, 0x000d, "UI", studyInstanceUID),
        encodeElement(0x0020, 0x000e, "UI", seriesInstanceUID),
    ];

    return Buffer.concat([
        preamble,
        magic,
        metaLengthEl,
        ...bodyElements,
        ...datasetElements,
    ]);
}

// ── Test UIDs ─────────────────────────────────────────────────────────────────

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.200";
const SERIES_UID = "1.2.840.10008.5.1.4.1.1.2.200.1";
const SOP_UID = "1.2.840.10008.5.1.4.1.1.2.200.1.1";
const CLASS_UID = "1.2.840.10008.5.1.4.1.1.2";

// ── Binary response parser for supertest ──────────────────────────────────────

function binaryParser(res, callback) {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.on("end", () => callback(null, Buffer.concat(chunks)));
}

// ── Cleanup ──────────────────────────────────────────────────────────────────

async function rmdirIfExists(dirPath) {
    try {
        await fs.promises.rm(dirPath, { recursive: true, force: true });
    } catch {
        // ignore
    }
}

afterEach(async () => {
    await rmdirIfExists(path.join(dicomRootFolder, STUDY_UID));
    // Also clean up any remapped UID directories
    const entries = await fs.promises.readdir(dicomRootFolder).catch(() => []);
    for (const entry of entries) {
        if (entry.startsWith("2.25.")) {
            await rmdirIfExists(path.join(dicomRootFolder, entry));
        }
    }
});

// ── Standalone endpoint tests ────────────────────────────────────────────────

describe("De-identify endpoint — POST /deidentify/instances", () => {
    test("returns 200 with de-identified DICOM", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            patientName: "DOE^JOHN",
            patientID: "PAT001",
        });

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/dicom")
            .buffer(true)
            .parse(binaryParser)
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toMatch(/application\/dicom/);

        const ds = dicomParser.parseDicom(res.body);
        expect(ds.string("x00100010").trim()).toBe("");
        expect(ds.string("x00100020").trim()).toBe("");
    });

    test("returns X-Deidentify-Profile header", async () => {
        const dicomBuffer = buildDicomBufferWithPhi();

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.headers["x-deidentify-profile"]).toBe("basic");
    });

    test("returns X-Deidentify-Modifications-Count header", async () => {
        const dicomBuffer = buildDicomBufferWithPhi();

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        const count = parseInt(res.headers["x-deidentify-modifications-count"]);
        expect(count).toBeGreaterThan(0);
    });

    test("returns 415 for wrong Content-Type", async () => {
        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/json")
            .send("{}");

        expect(res.status).toBe(415);
    });

    test("returns 400 for empty body", async () => {
        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/dicom")
            .send(Buffer.alloc(0));

        expect(res.status).toBe(400);
    });

    test("returns 400 for invalid profile", async () => {
        const dicomBuffer = buildDicomBufferWithPhi();

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances?profile=invalid`)
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(400);
    });

    test("supports retain-dates profile", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            patientBirthDate: "19800101",
            patientName: "DOE^JOHN",
        });

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances?profile=retain-dates`)
            .set("Content-Type", "application/dicom")
            .buffer(true)
            .parse(binaryParser)
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.headers["x-deidentify-profile"]).toBe("retain-dates");

        const ds = dicomParser.parseDicom(res.body);
        expect(ds.string("x00100030").trim()).toBe("19800101");
        expect(ds.string("x00100010").trim()).toBe("");
    });

    test("supports remapUids=false", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
        });

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances?remapUids=false`)
            .set("Content-Type", "application/dicom")
            .buffer(true)
            .parse(binaryParser)
            .send(dicomBuffer);

        expect(res.status).toBe(200);

        const ds = dicomParser.parseDicom(res.body);
        expect(ds.string("x0020000d").trim()).toBe(STUDY_UID);
    });

    test("remaps UIDs by default", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
        });

        const res = await request(buildApp())
            .post(`${DEIDENTIFY_PREFIX}/instances`)
            .set("Content-Type", "application/dicom")
            .buffer(true)
            .parse(binaryParser)
            .send(dicomBuffer);

        expect(res.status).toBe(200);

        const ds = dicomParser.parseDicom(res.body);
        const newStudyUID = ds.string("x0020000d").trim();
        expect(newStudyUID).not.toBe(STUDY_UID);
        expect(newStudyUID.startsWith("2.25.")).toBe(true);
    });
});

// ── STOW-RS with ?deidentify=true ────────────────────────────────────────────

describe("STOW-RS with ?deidentify=true", () => {
    test("stores de-identified instance and returns 200", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
            patientName: "DOE^JOHN",
            patientID: "PAT001",
        });

        const res = await request(buildApp())
            .post(
                `${STOW_PREFIX}/studies/${STUDY_UID}?deidentify=true&profile=basic`,
            )
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("00081199"); // ReferencedSOPSequence
        expect(res.body).not.toHaveProperty("00081198"); // No failures
    });

    test("stored file has PHI removed", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
            patientName: "DOE^JOHN",
            patientID: "PAT001",
        });

        const res = await request(buildApp())
            .post(
                `${STOW_PREFIX}/studies/${STUDY_UID}?deidentify=true&profile=basic`,
            )
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);

        // The SOP Instance UID in the response is the remapped one
        const refSeq = res.body["00081199"].Value[0];
        const storedSopUID = refSeq["00081155"].Value[0];

        // Find the stored file (UIDs are remapped so we look for 2.25. directories)
        const studyDirs = await fs.promises.readdir(dicomRootFolder);
        const remappedStudyDir = studyDirs.find((d) => d.startsWith("2.25."));
        expect(remappedStudyDir).toBeDefined();

        // Read stored file and verify PHI is blanked
        const studyPath = path.join(dicomRootFolder, remappedStudyDir);
        const seriesDirs = await fs.promises.readdir(studyPath);
        const seriesPath = path.join(studyPath, seriesDirs[0]);
        const files = await fs.promises.readdir(seriesPath);
        const filePath = path.join(seriesPath, files[0]);

        const storedBuffer = await fs.promises.readFile(filePath);
        const ds = dicomParser.parseDicom(storedBuffer);

        expect(ds.string("x00100010").trim()).toBe("");
        expect(ds.string("x00100020").trim()).toBe("");
    });

    test("skips UID mismatch check when de-identifying", async () => {
        // The file's Study UID will be remapped and won't match the path —
        // this should NOT cause a FailedSOPSequence
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });

        const res = await request(buildApp())
            .post(
                `${STOW_PREFIX}/studies/${STUDY_UID}?deidentify=true`,
            )
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("00081199");
        expect(res.body).not.toHaveProperty("00081198");
    });

    test("supports profile query parameter", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
            patientName: "DOE^JOHN",
            institutionName: "HOSPITAL",
        });

        const res = await request(buildApp())
            .post(
                `${STOW_PREFIX}/studies/${STUDY_UID}?deidentify=true&profile=retain-device`,
            )
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("00081199");
    });

    test("returns failure for invalid profile in STOW-RS", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });

        const res = await request(buildApp())
            .post(
                `${STOW_PREFIX}/studies/${STUDY_UID}?deidentify=true&profile=invalid`,
            )
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("00081198"); // FailedSOPSequence
    });

    test("normal STOW-RS still works without deidentify param", async () => {
        const dicomBuffer = buildDicomBufferWithPhi({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });

        const res = await request(buildApp())
            .post(`${STOW_PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "application/dicom")
            .send(dicomBuffer);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty("00081199");

        // Verify original PHI is preserved
        const filePath = path.join(
            dicomRootFolder,
            STUDY_UID,
            SERIES_UID,
            SOP_UID,
        );
        const storedBuffer = await fs.promises.readFile(filePath);
        const ds = dicomParser.parseDicom(storedBuffer);
        expect(ds.string("x00100010").trim()).toBe("DOE^JOHN");
    });
});
