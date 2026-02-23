/**
 * @fileoverview WADO-RS (Web Access to DICOM Objects) router.
 * Implements the DICOM PS3.18 WADO-RS service for retrieving DICOM instances
 * via HTTP GET.
 *
 * Endpoints:
 *   GET /studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID
 */

import { Router } from "express";
import { requireMultipartAccept } from "../middleware/contentNegotiation.js";
import { NotImplementedError } from "../errors.js";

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
     * Retrieve a single DICOM instance as a multipart/related response.
     *
     * Path parameters:
     *   - studyInstanceUID  - Study Instance UID (0020000D)
     *   - seriesInstanceUID - Series Instance UID (0020000E)
     *   - sopInstanceUID    - SOP Instance UID (00080018)
     *
     * Request headers:
     *   Accept: multipart/related
     *
     * Response (200 OK):
     *   Content-Type: multipart/related; type="application/dicom"
     *   Body: Single DICOM instance serialized as a multipart part
     *
     * Response (404 Not Found):
     *   If the specified study, series, or instance does not exist.
     *
     * @stub Multipart response serialisation not yet implemented.
     */
    router.get(
        "/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID",
        requireMultipartAccept(),
        async (req, res, next) => {
            try {
                const { studyInstanceUID, seriesInstanceUID, sopInstanceUID } =
                    req.params;

                // TODO: Call storage.getInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID)
                //       This will throw NotFoundError if the instance does not exist
                // TODO: Build a multipart/related response:
                //   1. Choose a unique boundary string (e.g. uuid or fixed token)
                //   2. Write response header: Content-Type: multipart/related; type="application/dicom"; boundary=<boundary>
                //   3. Write one multipart part containing the raw DICOM bytes from InstanceRecord.buffer:
                //        --<boundary>\r\n
                //        Content-Type: application/dicom\r\n
                //        \r\n
                //        <buffer bytes>
                //        \r\n--<boundary>--\r\n
                // TODO: Set status 200 and send the multipart response
                next(
                    new NotImplementedError(
                        `WADO-RS retrieve instance ${sopInstanceUID} is not yet implemented`,
                    ),
                );
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
