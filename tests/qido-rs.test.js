/**
 * @fileoverview QIDO-RS integration tests.
 * Tests the QIDO-RS router endpoints using supertest against a full Express
 * app wired with a MemoryBackend.
 */

import request from "supertest";
import { createApp } from "../src/index.js";
import { MemoryBackend } from "../src/backends/memory.js";

const PREFIX = "/qido";

/**
 * Returns a new app instance backed by a fresh MemoryBackend.
 * @returns {{ app: import('express').Application, storage: MemoryBackend }}
 */
function setup() {
    const storage = new MemoryBackend();
    const app = createApp(storage, { qidoPrefix: PREFIX });
    return { app, storage };
}

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.1";

// ── GET /studies ──────────────────────────────────────────────────────────────

describe("QIDO-RS GET /studies", () => {
    it("responds with 501 Not Implemented", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .set("Accept", "application/dicom+json");

        expect(res.status).toBe(501);
        expect(res.body).toHaveProperty("error");
    });

    it("returns 415 Unsupported Media Type when Accept header is incompatible", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .set("Accept", "text/html");

        expect(res.status).toBe(415);
    });

    it("accepts wildcard Accept header", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .set("Accept", "*/*");

        // Should pass content negotiation and reach the stub
        expect(res.status).toBe(501);
    });

    it("accepts application/json Accept header", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .set("Accept", "application/json");

        expect(res.status).toBe(501);
    });

    it("returns a JSON error body with status 501", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .set("Accept", "application/dicom+json");

        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("message");
        expect(res.body).toHaveProperty("status", 501);
    });

    it("accepts query parameters without error", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies`)
            .query({
                PatientID: "P001",
                StudyDate: "20240101",
                limit: 10,
                offset: 0,
            })
            .set("Accept", "application/dicom+json");

        // Query params don't affect routing — still hits stub
        expect(res.status).toBe(501);
    });

    it("returns 404 for an unrecognised path under /studies", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/unknown-endpoint`)
            .set("Accept", "application/dicom+json");

        expect(res.status).toBe(404);
    });
});

// ── GET /studies/:studyInstanceUID/series ─────────────────────────────────────

describe("QIDO-RS GET /studies/:studyInstanceUID/series", () => {
    it("responds with 501 Not Implemented", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .set("Accept", "application/dicom+json");

        expect(res.status).toBe(501);
        expect(res.body).toHaveProperty("error");
    });

    it("returns 415 when Accept header is incompatible", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .set("Accept", "text/plain");

        expect(res.status).toBe(415);
    });

    it("includes the studyInstanceUID in the error message", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .set("Accept", "application/dicom+json");

        expect(res.body.message).toContain(STUDY_UID);
    });

    it("returns a JSON error body with status 501", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .set("Accept", "application/dicom+json");

        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("status", 501);
    });

    it("accepts query parameters without error", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .query({ Modality: "CT", limit: 5 })
            .set("Accept", "application/dicom+json");

        expect(res.status).toBe(501);
    });

    it("accepts wildcard Accept header", async () => {
        const { app } = setup();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/series`)
            .set("Accept", "*/*");

        expect(res.status).toBe(501);
    });
});
