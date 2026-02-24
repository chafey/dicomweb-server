/**
 * @fileoverview WADO-RS integration tests.
 * Tests the single instance retrieval endpoint against a full Express app
 * backed by MemoryBackend.
 *
 * The implementation reads DICOM files directly from disk, so tests that
 * exercise the 200 path write a minimal DICOM P10 file to dicomRootFolder
 * before making the request and clean it up afterward.
 */

import request from "supertest";
import fs from "fs";
import path from "path";
import { createApp } from "../src/index.js";
import { MemoryBackend } from "../src/backends/memory.js";
import { dicomRootFolder } from "../src/config.js";

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.1";
const SERIES_UID = "1.2.840.10008.5.1.4.1.1.2.2";
const SOP_UID = "1.2.840.10008.5.1.4.1.1.2.3";

const PREFIX = "/wado";

function buildApp() {
    return createApp(new MemoryBackend(), { wadoPrefix: PREFIX });
}

const INSTANCE_URL = `${PREFIX}/studies/${STUDY_UID}/series/${SERIES_UID}/instances/${SOP_UID}`;

// ── Minimal DICOM P10 builder ─────────────────────────────────────────────────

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
    studyInstanceUID = STUDY_UID,
    seriesInstanceUID = SERIES_UID,
    sopInstanceUID = SOP_UID,
    sopClassUID = "1.2.840.10008.5.1.4.1.1.2",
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

// ── Disk helpers ──────────────────────────────────────────────────────────────

async function writeDicomFile(studyUID, seriesUID, sopUID, buffer) {
    const dir = path.join(dicomRootFolder, studyUID, seriesUID);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, sopUID), buffer);
}

async function removeStudyDir(studyUID) {
    try {
        await fs.promises.rm(path.join(dicomRootFolder, studyUID), {
            recursive: true,
            force: true,
        });
    } catch {
        // ignore
    }
}

// ── Content negotiation ───────────────────────────────────────────────────────

describe("WADO-RS content negotiation", () => {
    test("returns 415 when Accept is text/html", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "text/html");
        expect(res.status).toBe(415);
    });

    test("returns 415 when Accept is application/json", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "application/json");
        expect(res.status).toBe(415);
    });

    test("returns 415 error body with error and message fields", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "text/plain");
        expect(res.status).toBe(415);
        expect(res.body).toHaveProperty("error");
        expect(res.body).toHaveProperty("message");
    });
});

// ── Routing ───────────────────────────────────────────────────────────────────

describe("WADO-RS routing", () => {
    test("returns 404 for an unrecognised path", async () => {
        const res = await request(buildApp())
            .get(`${PREFIX}/studies/${STUDY_UID}/unknown-endpoint`)
            .set("Accept", "*/*");
        expect(res.status).toBe(404);
    });
});

// ── Instance not found ────────────────────────────────────────────────────────

describe("WADO-RS instance not found", () => {
    test("returns 404 when the file does not exist on disk", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related");
        expect(res.status).toBe(404);
    });

    test("returns 404 with an error body", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related");
        expect(res.body).toHaveProperty("error");
        expect(res.body).toHaveProperty("message");
    });

    test("returns 404 when Accept is wildcard and file does not exist", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "*/*");
        expect(res.status).toBe(404);
    });
});

// ── Happy path ────────────────────────────────────────────────────────────────

describe("WADO-RS happy path — instance exists on disk", () => {
    const dicomBuffer = buildDicomBuffer();

    beforeEach(async () => {
        await writeDicomFile(STUDY_UID, SERIES_UID, SOP_UID, dicomBuffer);
    });

    afterEach(async () => {
        await removeStudyDir(STUDY_UID);
    });

    test("responds with 200 OK", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });
        expect(res.status).toBe(200);
    });

    test("response Content-Type is multipart/related with application/dicom type", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });
        expect(res.headers["content-type"]).toMatch(/multipart\/related/);
        expect(res.headers["content-type"]).toMatch(/application\/dicom/);
    });

    test("response Content-Type includes a boundary parameter", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });
        expect(res.headers["content-type"]).toMatch(/boundary=/);
    });

    test("response body contains the DICOM preamble magic bytes (DICM)", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });

        // The raw response body is the full multipart envelope; the DICOM
        // magic bytes 'DICM' appear at offset 128 within the DICOM part but
        // somewhere inside the overall response buffer.
        const body = res.body;
        const dicmMagic = Buffer.from("DICM", "ascii");
        expect(body.indexOf(dicmMagic)).toBeGreaterThan(-1);
    });

    test("response body contains the raw DICOM bytes verbatim", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "multipart/related")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });

        // The full DICOM buffer must appear contiguously inside the multipart body.
        const body = res.body;
        expect(body.indexOf(dicomBuffer)).toBeGreaterThan(-1);
    });

    test("accepts wildcard Accept header and returns 200", async () => {
        const res = await request(buildApp())
            .get(INSTANCE_URL)
            .set("Accept", "*/*")
            .buffer(true)
            .parse((res, callback) => {
                const chunks = [];
                res.on("data", (c) => chunks.push(c));
                res.on("end", () => callback(null, Buffer.concat(chunks)));
            });
        expect(res.status).toBe(200);
    });
});
