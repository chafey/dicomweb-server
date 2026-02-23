/**
 * @fileoverview STOW-RS integration tests.
 * Uses supertest to drive the full Express app with a MemoryBackend.
 */

import request from "supertest";
import { createApp, MemoryBackend } from "../src/index.js";

const PREFIX = "/wado";
const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2";

function buildApp() {
    return createApp(new MemoryBackend(), { prefix: PREFIX });
}

function multipartBody(boundary) {
    return `--${boundary}\r\nContent-Type: application/dicom\r\n\r\n\r\n--${boundary}--`;
}

function multipartContentType(boundary) {
    return `multipart/related; type="application/dicom"; boundary=${boundary}`;
}

describe("STOW-RS POST /studies/:studyInstanceUID", () => {
    it("returns 501 when Content-Type is multipart/related (stub)", async () => {
        const boundary = "test-boundary";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(multipartBody(boundary));

        expect(res.status).toBe(501);
        expect(res.body).toHaveProperty("error", "NotImplementedError");
    });

    it("returns a descriptive message referencing the studyInstanceUID", async () => {
        const boundary = "boundary-abc";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(multipartBody(boundary));

        expect(res.status).toBe(501);
        expect(res.body.message).toContain(STUDY_UID);
    });

    it("returns 501 with a JSON error body", async () => {
        const boundary = "boundary-xyz";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", multipartContentType(boundary))
            .send(multipartBody(boundary));

        expect(res.headers["content-type"]).toMatch(/json/);
        expect(res.body).toHaveProperty("status", 501);
        expect(res.body.message).toMatch(/not yet implemented/i);
    });

    it("returns 415 when Content-Type is application/json", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "application/json")
            .send("{}");

        expect(res.status).toBe(415);
        expect(res.body).toHaveProperty("error");
    });

    it("returns 415 when Content-Type is application/octet-stream", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "application/octet-stream")
            .send(Buffer.from([0x00]));

        expect(res.status).toBe(415);
    });

    it("returns 415 with a descriptive error message when Content-Type is wrong", async () => {
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}`)
            .set("Content-Type", "text/plain")
            .send("not dicom");

        expect(res.status).toBe(415);
        expect(res.body).toHaveProperty("message");
    });

    it("returns 404 for POST /studies (no studyInstanceUID)", async () => {
        const boundary = "test-boundary";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies`)
            .set("Content-Type", multipartContentType(boundary))
            .send(multipartBody(boundary));

        expect(res.status).toBe(404);
    });

    it("returns 404 for an unknown path under /studies/:uid", async () => {
        const boundary = "test-boundary";
        const res = await request(buildApp())
            .post(`${PREFIX}/studies/${STUDY_UID}/unknown`)
            .set("Content-Type", multipartContentType(boundary))
            .send(multipartBody(boundary));

        expect(res.status).toBe(404);
    });
});
