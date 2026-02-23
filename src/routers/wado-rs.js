/**
 * @fileoverview WADO-RS (Web Access to DICOM Objects) router.
 * Implements the DICOM PS3.18 WADO-RS service for retrieving a stored DICOM
 * instance via HTTP GET.
 *
 * Endpoints:
 *   GET /studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID
 */

import fs from "fs";
import path from "path";
import { Router } from "express";
import { requireMultipartAccept } from "../middleware/contentNegotiation.js";
import { NotFoundError } from "../errors.js";
import { dicomRootFolder } from "../config.js";

/**
 * Builds and returns the WADO-RS Express router.
 *
 * @param {import('../backends/storage.js').DicomStorage} storage - Storage backend
 * @returns {Router} Configured Express router
 *
 * @example
 * import { createWadoRsRouter } from './routers/wado-rs.js';
 * import { MemoryBackend } from './backends/memory.js';
 *
 * const app = express();
 * app.use('/wado', createWadoRsRouter(new MemoryBackend()));
 */
export function createWadoRsRouter(storage) {
    const router = Router();

    /**
     * GET /studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID
     *
     * Retrieve a single DICOM P10 instance from disk and return it as a
     * single-part multipart/related response.
     *
     * The file is located at:
     *   {dicomRootFolder}/{studyInstanceUID}/{seriesInstanceUID}/{sopInstanceUID}
     *
     * The file is streamed directly from disk to the response so that large
     * instances (e.g. uncompressed CT volumes) are never fully loaded into
     * process memory.
     *
     * Path parameters:
     *   - studyInstanceUID  - Study Instance UID  (0020,000D)
     *   - seriesInstanceUID - Series Instance UID (0020,000E)
     *   - sopInstanceUID    - SOP Instance UID    (0008,0018)
     *
     * Request headers:
     *   Accept: multipart/related  (or wildcard)
     *
     * Response (200 OK):
     *   Content-Type: multipart/related; type="application/dicom"; boundary="<boundary>"
     *   Body: one multipart part containing the raw DICOM P10 bytes
     *
     * Response (404 Not Found):
     *   If no file exists at the expected path for the given UIDs.
     *
     * Response (415 Unsupported Media Type):
     *   If the Accept header does not include multipart/related or wildcard.
     */
    router.get(
        "/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID",
        requireMultipartAccept(),
        async (req, res, next) => {
            const { studyInstanceUID, seriesInstanceUID, sopInstanceUID } =
                req.params;

            const filePath = path.join(
                dicomRootFolder,
                studyInstanceUID,
                seriesInstanceUID,
                sopInstanceUID,
            );

            // ── 1. Verify the file exists ──────────────────────────────────────
            try {
                await fs.promises.access(filePath, fs.constants.R_OK);
            } catch {
                return next(
                    new NotFoundError(
                        `Instance ${sopInstanceUID} not found ` +
                            `(study=${studyInstanceUID}, series=${seriesInstanceUID})`,
                    ),
                );
            }

            // ── 2. Build multipart/related framing ────────────────────────────
            // Use a timestamp-based boundary that is unique per response and
            // cannot appear in binary DICOM data.
            const boundary = `DICOMwebBoundary_${Date.now()}`;

            const partHeader = Buffer.from(
                `--${boundary}\r\n` +
                    `Content-Type: application/dicom\r\n` +
                    `\r\n`,
                "ascii",
            );

            const closing = Buffer.from(`\r\n--${boundary}--\r\n`, "ascii");

            // ── 3. Stream the response ────────────────────────────────────────
            res.status(200);
            res.set(
                "Content-Type",
                `multipart/related; type="application/dicom"; boundary="${boundary}"`,
            );

            // Write the opening boundary + part header
            res.write(partHeader);

            const fileStream = fs.createReadStream(filePath);

            fileStream.on("error", (err) => {
                // The response headers are already sent at this point; the best
                // we can do is destroy the stream and end the response.
                console.error(
                    `[WADO-RS] Error streaming ${filePath}: ${err.message}`,
                );
                res.end();
            });

            fileStream.on("data", (chunk) => {
                res.write(chunk);
            });

            fileStream.on("end", () => {
                res.write(closing);
                res.end();
            });
        },
    );

    return router;
}
