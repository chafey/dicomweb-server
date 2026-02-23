/**
 * @fileoverview STOW-RS (Store Over the Web) router.
 * Implements the DICOM PS3.18 STOW-RS service for storing DICOM instances
 * via HTTP POST with multipart/related request bodies.
 *
 * Endpoints:
 *   POST /studies/:studyInstanceUID  - Store instances scoped to a study
 */

import { Router } from "express";
import { requireMultipartContentType } from "../middleware/contentNegotiation.js";
import { NotImplementedError } from "../errors.js";

/**
 * Builds and returns the STOW-RS Express router.
 *
 * @param {import('../backends/storage.js').DicomStorage} storage - Storage backend
 * @returns {Router} Configured Express router
 *
 * @example
 * import { createStowRsRouter } from './routers/stow-rs.js';
 * import { MemoryBackend } from './backends/memory.js';
 *
 * const app = express();
 * app.use('/wado', createStowRsRouter(new MemoryBackend()));
 */
export function createStowRsRouter(storage) {
    const router = Router();

    /**
     * POST /studies/:studyInstanceUID
     *
     * Store one or more DICOM instances scoped to a specific study.
     * All instances in the request body must belong to the specified study;
     * instances belonging to a different study should be rejected.
     *
     * Request:
     *   Content-Type: multipart/related; type="application/dicom"
     *   Body: one or more DICOM part(s) belonging to the specified study
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: DICOM PS3.18 store response detailing succeeded/failed instances
     *
     * @stub Multipart body parsing and DICOM metadata extraction not yet implemented.
     */
    router.post(
        "/studies/:studyInstanceUID",
        requireMultipartContentType(),
        async (req, res, next) => {
            try {
                const { studyInstanceUID } = req.params;

                // TODO: Parse multipart/related body (e.g. using busboy or dicom-multipart)
                // TODO: For each DICOM part:
                //   1. Extract UIDs from DICOM header
                //   2. Verify that the instance's studyInstanceUID matches req.params.studyInstanceUID;
                //      if not, add to FailedSOPSequence with reason "Study Instance UID mismatch"
                //   3. Extract metadata attributes (patient, study, series, instance level)
                //   4. Call storage.storeInstance({ studyInstanceUID, seriesInstanceUID, sopInstanceUID, metadata, buffer })
                //   5. Track succeeded and failed instances for the response
                // TODO: Return DICOM PS3.18 store response JSON with ReferencedSOPSequence
                //       and FailedSOPSequence populated from the store results
                next(
                    new NotImplementedError(
                        `STOW-RS store to /studies/${studyInstanceUID} is not yet implemented`,
                    ),
                );
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
