/**
 * @fileoverview STOW-RS integration tests.
 * Exercises the full POST /studies/:studyInstanceUID implementation using
 * supertest against a real Express app backed by MemoryBackend.
 *
 * Multipart bodies are constructed in-process so no fixture files are needed.
 * DICOM P10 buffers are synthesised using the same minimal builder used in
 * parseDicomUids.test.js.
 */

import request from "supertest";
import fs from "fs";
import path from "path";
import { createApp, MemoryBackend } from "../src/index.js";
import { dicomRootFolder } from "../src/config.js";

// ── App factory ───────────────────────────────────────────────────────────────

const PREFIX = "/stow";

function buildApp() {
    return createApp(new MemoryBackend(), { stowPrefix: PREFIX });
}

// ── Minimal DICOM P10 builder (mirrors parseDicomUids.test.js) ────────────────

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

function buildDicomBuffer({
    studyInstanceUID = "1.2.3.4.5",
    seriesInstanceUID = "1.2.3.4.5.1",
    sopInstanceUID = "1.2.3.4.5.1.1",
    sopClassUID = "1.2.840.10008.5.1.4.1.1.2",
} = {}) {
    const preamble = Buffer.alloc(128, 0);
    const magic = Buffer.from("DICM", "ascii");

    const metaVersionEl = Buffer.concat([
        (() => {
            const b = Buffer.alloc(8);
            writeUInt16LE(b, 0, 0x0002);
            writeUInt16LE(b, 2, 0x0001);
            b[4] = 79;
            b[5] = 66; // VR = 'OB'
            writeUInt16LE(b, 6, 2);
            return b;
        })(),
        Buffer.from([0x00, 0x01]),
    ]);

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

    const datasetElements = [
        encodeElement(0x0008, 0x0016, "UI", sopClassUID),
        encodeElement(0x0008, 0x0018, "UI", sopInstanceUID),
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

// ── Multipart body builder ────────────────────────────────────────────────────

/**
 * Builds a multipart/related body containing one or more DICOM parts.
 *
 * @param {Buffer[]} parts - Raw DICOM P10 bytes for each part
 * @param {string}   boundary
 * @returns {Buffer}
 */
function buildMultipartBody(parts, boundary) {
    const chunks = [];
    for (const part of parts) {
        chunks.push(
            Buffer.from(
                `--${boundary}\r\nContent-Type: application/dicom\r\n\r\n`,
                "ascii",
            ),
        );
        chunks.push(part);
        chunks.push(Buffer.from("\r\n", "ascii"));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, "ascii"));
    return Buffer.concat(chunks);
}

function multipartContentType(boundary) {
    return `multipart/related; type="application/dicom"; boundary=${boundary}`;
}

// ── Test UIDs ─────────────────────────────────────────────────────────────────

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.100";
const SERIES_UID = "1.2.840.10008.5.1.4.1.1.2.100.1";
const SOP_UID = "1.2.840.10008.5.1.4.1.1.2.100.1.1";
const CLASS_UID = "1.2.840.10008.5.1.4.1.1.2";

// ── Cleanup helpers ───────────────────────────────────────────────────────────

async function rmdirIfExists(dirPath) {
    try {
        await fs.promises.rm(dirPath, { recursive: true, force: true });
    } catch {
        // ignore
    }
}

afterEach(async () => {
    await rmdirIfExists(path.join(dicomRootFolder, STUDY_UID));
});

// ── Content-Type validation ───────────────────────────────────────────────────

describe("STOW-RS content-type validation", () => {
    test("returns 415 when Content-Type is application/json", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "application/json")
            .send("{}");
        expect(res.status).toBe(415);
    });

    test("returns 415 when Content-Type is application/octet-stream", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "application/octet-stream")
            .send(Buffer.from([0x00]));
        expect(res.status).toBe(415);
    });

    test("returns 415 error body with an error field", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "text/plain")
            .send("not dicom");
        expect(res.status).toBe(415);
        expect(res.body).toHaveProperty("error");
        expect(res.body).toHaveProperty("message");
    });
});

// ── Empty body ────────────────────────────────────────────────────────────────

describe("STOW-RS empty body", () => {
    test("returns 400 when the multipart body contains no parts", async () => {
        const boundary = "empty-boundary";
        const emptyBody = Buffer.from(`--${boundary}--\r\n`, "ascii");

        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(emptyBody);

        expect(res.status).toBe(400);
        expect(res.body).toHaveProperty("error");
    });
});

// ── Routing ───────────────────────────────────────────────────────────────────

describe("STOW-RS routing", () => {
    test("returns 404 for POST /studies (no studyInstanceUID)", async () => {
        const boundary = "test-boundary";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies`)
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([], boundary));
        expect(res.status).toBe(404);
    });

    test("returns 404 for an unknown path", async () => {
        const boundary = "test-boundary";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}/unknown`)
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([], boundary));
        expect(res.status).toBe(404);
    });
});

// ── Happy path ────────────────────────────────────────────────────────────────

describe("STOW-RS happy path — single valid instance", () => {
    const boundary = "happy-boundary";

    let res;

    beforeEach(async () => {
        const dicomBuffer = buildDicomBuffer({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });

        res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([dicomBuffer], boundary));
    });

    test("responds with 200 OK", () => {
        expect(res.status).toBe(200);
    });

    test("response Content-Type is application/dicom+json", () => {
        expect(res.headers["content-type"]).toMatch(/application\/dicom\+json/);
    });

    test("response body contains ReferencedSOPSequence (00081199)", () => {
        expect(res.body).toHaveProperty("00081199");
        expect(res.body["00081199"].vr).toBe("SQ");
    });

    test("ReferencedSOPSequence contains one entry", () => {
        const seq = res.body["00081199"].Value;
        expect(Array.isArray(seq)).toBe(true);
        expect(seq).toHaveLength(1);
    });

    test("ReferencedSOPSequence entry contains the correct SOPInstanceUID", () => {
        const entry = res.body["00081199"].Value[0];
        expect(entry["00081155"].Value[0]).toBe(SOP_UID);
    });

    test("ReferencedSOPSequence entry contains the correct SOPClassUID", () => {
        const entry = res.body["00081199"].Value[0];
        expect(entry["00081150"].Value[0]).toBe(CLASS_UID);
    });

    test("response body does NOT contain FailedSOPSequence (00081198)", () => {
        expect(res.body).not.toHaveProperty("00081198");
    });

    test("DICOM file exists on disk at the expected path", async () => {
        const expectedPath = path.join(
            dicomRootFolder,
            STUDY_UID,
            SERIES_UID,
            SOP_UID,
        );
        const stat = await fs.promises.stat(expectedPath);
        expect(stat.isFile()).toBe(true);
    });

    test("DICOM file on disk has non-zero size", async () => {
        const expectedPath = path.join(
            dicomRootFolder,
            STUDY_UID,
            SERIES_UID,
            SOP_UID,
        );
        const stat = await fs.promises.stat(expectedPath);
        expect(stat.size).toBeGreaterThan(0);
    });
});

// ── Multiple instances ────────────────────────────────────────────────────────

describe("STOW-RS happy path — multiple valid instances", () => {
    const boundary = "multi-boundary";
    const SOP_UID_2 = "1.2.840.10008.5.1.4.1.1.2.100.1.2";

    let res;

    beforeEach(async () => {
        const dicom1 = buildDicomBuffer({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });
        const dicom2 = buildDicomBuffer({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID_2,
            sopClassUID: CLASS_UID,
        });

        res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([dicom1, dicom2], boundary));

        // Cleanup second SOP file too
        afterEach(async () => {
            await rmdirIfExists(path.join(dicomRootFolder, STUDY_UID));
        });
    });

    test("responds with 200 OK", () => {
        expect(res.status).toBe(200);
    });

    test("ReferencedSOPSequence contains two entries", () => {
        const seq = res.body["00081199"]?.Value ?? [];
        expect(seq).toHaveLength(2);
    });

    test("both SOP UIDs appear in ReferencedSOPSequence", () => {
        const uids = res.body["00081199"].Value.map(
            (e) => e["00081155"].Value[0],
        );
        expect(uids).toContain(SOP_UID);
        expect(uids).toContain(SOP_UID_2);
    });

    test("both files exist on disk", async () => {
        for (const sopUID of [SOP_UID, SOP_UID_2]) {
            const p = path.join(dicomRootFolder, STUDY_UID, SERIES_UID, sopUID);
            const stat = await fs.promises.stat(p);
            expect(stat.isFile()).toBe(true);
        }
    });
});

// ── Study UID mismatch ────────────────────────────────────────────────────────

describe("STOW-RS Study UID mismatch", () => {
    const boundary = "mismatch-boundary";
    const WRONG_STUDY = "9.9.9.9.9.9.9";

    let res;

    beforeEach(async () => {
        const dicomBuffer = buildDicomBuffer({
            studyInstanceUID: WRONG_STUDY, // does NOT match the path parameter
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID,
            sopClassUID: CLASS_UID,
        });

        res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`) // path says STUDY_UID
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([dicomBuffer], boundary));

        afterEach(async () => {
            await rmdirIfExists(path.join(dicomRootFolder, WRONG_STUDY));
        });
    });

    test("responds with 200 OK (per PS3.18 — failures go in FailedSOPSequence)", () => {
        expect(res.status).toBe(200);
    });

    test("response body contains FailedSOPSequence (00081198)", () => {
        expect(res.body).toHaveProperty("00081198");
        expect(res.body["00081198"].vr).toBe("SQ");
    });

    test("FailedSOPSequence contains one entry", () => {
        const seq = res.body["00081198"].Value;
        expect(seq).toHaveLength(1);
    });

    test("FailedSOPSequence entry contains FailureReason (00081197)", () => {
        const entry = res.body["00081198"].Value[0];
        expect(entry).toHaveProperty("00081197");
        // 0xA900 = 43264 — Data Set does not match SOP class / study UID mismatch
        expect(entry["00081197"].Value[0]).toBe(0xa900);
    });

    test("FailedSOPSequence entry contains the SOPInstanceUID of the rejected instance", () => {
        const entry = res.body["00081198"].Value[0];
        expect(entry["00081155"].Value[0]).toBe(SOP_UID);
    });

    test("response body does NOT contain ReferencedSOPSequence", () => {
        expect(res.body).not.toHaveProperty("00081199");
    });

    test("no file is written to disk for the mismatched instance", async () => {
        const wrongPath = path.join(
            dicomRootFolder,
            WRONG_STUDY,
            SERIES_UID,
            SOP_UID,
        );
        await expect(fs.promises.stat(wrongPath)).rejects.toThrow();
    });
});

// ── Invalid DICOM part ────────────────────────────────────────────────────────

describe("STOW-RS invalid DICOM part", () => {
    const boundary = "invalid-boundary";

    let res;

    beforeEach(async () => {
        const garbage = Buffer.from("this is not a dicom file");

        res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(buildMultipartBody([garbage], boundary));
    });

    test("responds with 200 OK", () => {
        expect(res.status).toBe(200);
    });

    test("response body contains FailedSOPSequence (00081198)", () => {
        expect(res.body).toHaveProperty("00081198");
    });

    test("FailedSOPSequence contains one entry", () => {
        expect(res.body["00081198"].Value).toHaveLength(1);
    });

    test("FailureReason is 0xC000 (cannot understand)", () => {
        const entry = res.body["00081198"].Value[0];
        expect(entry["00081197"].Value[0]).toBe(0xc000);
    });

    test("response body does NOT contain ReferencedSOPSequence", () => {
        expect(res.body).not.toHaveProperty("00081199");
    });
});

// ── Mixed success and failure ─────────────────────────────────────────────────

describe("STOW-RS mixed — one valid, one invalid, one mismatched", () => {
    const boundary = "mixed-boundary";
    const SOP_UID_VALID = "1.2.840.10008.5.1.4.1.1.2.100.1.1";
    const SOP_UID_MISMATCH = "1.2.840.10008.5.1.4.1.1.2.100.1.2";

    let res;

    beforeEach(async () => {
        const validDicom = buildDicomBuffer({
            studyInstanceUID: STUDY_UID,
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID_VALID,
            sopClassUID: CLASS_UID,
        });

        const mismatchedDicom = buildDicomBuffer({
            studyInstanceUID: "9.9.9.9.9", // wrong study
            seriesInstanceUID: SERIES_UID,
            sopInstanceUID: SOP_UID_MISMATCH,
            sopClassUID: CLASS_UID,
        });

        const garbagePart = Buffer.from("not dicom at all");

        res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(
                buildMultipartBody(
                    [validDicom, mismatchedDicom, garbagePart],
                    boundary,
                ),
            );

        afterEach(async () => {
            await rmdirIfExists(path.join(dicomRootFolder, "9.9.9.9.9"));
        });
    });

    test("responds with 200 OK", () => {
        expect(res.status).toBe(200);
    });

    test("ReferencedSOPSequence contains the one valid instance", () => {
        const seq = res.body["00081199"]?.Value ?? [];
        expect(seq).toHaveLength(1);
        expect(seq[0]["00081155"].Value[0]).toBe(SOP_UID_VALID);
    });

    test("FailedSOPSequence contains two entries (mismatch + invalid)", () => {
        const seq = res.body["00081198"]?.Value ?? [];
        expect(seq).toHaveLength(2);
    });

    test("valid file exists on disk", async () => {
        const p = path.join(
            dicomRootFolder,
            STUDY_UID,
            SERIES_UID,
            SOP_UID_VALID,
        );
        const stat = await fs.promises.stat(p);
        expect(stat.isFile()).toBe(true);
    });
});
