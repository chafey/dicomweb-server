/**
 * @fileoverview WADO-RS integration tests.
 * Tests the single instance retrieval endpoint against a full Express app
 * backed by MemoryBackend.
 */

import request from "supertest";
import { createApp } from "../src/index.js";
import { MemoryBackend } from "../src/backends/memory.js";

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.1";
const SERIES_UID = "1.2.840.10008.5.1.4.1.1.2.2";
const SOP_UID = "1.2.840.10008.5.1.4.1.1.2.3";

const PREFIX = "/wado";

function buildApp() {
    return createApp(new MemoryBackend(), { prefix: PREFIX });
}

describe("WADO-RS GET /studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID", () => {
    const path = `${PREFIX}/studies/${STUDY_UID}/series/${SERIES_UID}/instances/${SOP_UID}`;

    it("responds with 501 Not Implemented", async () => {
        const app = buildApp();
        const res = await request(app)
            .get(path)
            .set("Accept", "multipart/related");

        expect(res.status).toBe(501);
        expect(res.body.error).toBe("NotImplementedError");
    });

    it("returns a descriptive error message containing the sopInstanceUID", async () => {
        const app = buildApp();
        const res = await request(app)
            .get(path)
            .set("Accept", "multipart/related");

        expect(res.body.message).toContain(SOP_UID);
    });

    it("returns 415 when Accept header is not multipart/related", async () => {
        const app = buildApp();
        const res = await request(app).get(path).set("Accept", "text/html");

        expect(res.status).toBe(415);
    });

    it("returns 415 when Accept header is application/json", async () => {
        const app = buildApp();
        const res = await request(app)
            .get(path)
            .set("Accept", "application/json");

        expect(res.status).toBe(415);
    });

    it("accepts wildcard Accept header and returns 501", async () => {
        const app = buildApp();
        const res = await request(app).get(path).set("Accept", "*/*");

        expect(res.status).toBe(501);
    });

    it("returns a JSON error body", async () => {
        const app = buildApp();
        const res = await request(app)
            .get(path)
            .set("Accept", "multipart/related");

        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("status", 501);
        expect(res.body).toHaveProperty("message");
    });

    it("returns 404 for an unrecognised path", async () => {
        const app = buildApp();
        const res = await request(app)
            .get(`${PREFIX}/studies/${STUDY_UID}/unknown-endpoint`)
            .set("Accept", "*/*");

        expect(res.status).toBe(404);
    });
});
