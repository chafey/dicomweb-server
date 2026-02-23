/**
 * @fileoverview QIDO-RS (Query based on ID for DICOM Objects) router.
 * Implements the DICOM PS3.18 QIDO-RS service for searching DICOM studies
 * and series via HTTP GET.
 *
 * Endpoints:
 *   GET /studies                           - Search for studies
 *   GET /studies/:studyInstanceUID/series  - Search series in a study
 */

import { Router } from "express";
import { requireDicomJsonAccept } from "../middleware/contentNegotiation.js";
import { NotImplementedError } from "../errors.js";

/**
 * Builds and returns the QIDO-RS Express router.
 *
 * @param {import('../backends/storage.js').DicomStorage} storage - Storage backend
 * @returns {Router} Configured Express router
 *
 * @example
 * import { createQidoRsRouter } from './routers/qido-rs.js';
 * import { MemoryBackend } from './backends/memory.js';
 *
 * const app = express();
 * app.use('/wado', createQidoRsRouter(new MemoryBackend()));
 */
export function createQidoRsRouter(storage) {
    const router = Router();

    /**
     * GET /studies
     *
     * Search for studies matching the given query parameters.
     *
     * Supported query parameters (all optional):
     *   - PatientID           (00100020)
     *   - PatientName         (00100010)
     *   - StudyDate           (00080020) - exact or range (e.g. 20200101-20201231)
     *   - StudyTime           (00080030)
     *   - AccessionNumber     (00080050)
     *   - StudyInstanceUID    (0020000D)
     *   - StudyDescription    (00081030)
     *   - ModalitiesInStudy   (00080061)
     *   - limit               - maximum number of results (pagination)
     *   - offset              - number of results to skip (pagination)
     *   - fuzzymatching       - 'true' to enable fuzzy patient name matching
     *   - includefield        - comma-separated list of additional attributes to include
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: JSON array of study result objects (DICOM JSON model)
     *
     * @stub Query execution against storage backend not yet implemented.
     */
    router.get("/studies", requireDicomJsonAccept(), async (req, res, next) => {
        try {
            // TODO: Extract and validate query parameters from req.query
            // TODO: Map query param names to metadata attribute names used by the backend
            // TODO: Call storage.findStudies(queryParams)
            // TODO: Map results to DICOM JSON model (tags as hex keys, Value arrays)
            // TODO: Return 200 with JSON array; return 204 No Content if results are empty
            next(
                new NotImplementedError(
                    "QIDO-RS search for studies is not yet implemented",
                ),
            );
        } catch (err) {
            next(err);
        }
    });

    /**
     * GET /studies/:studyInstanceUID/series
     *
     * Search for series within a specific study matching the given query parameters.
     *
     * Path parameters:
     *   - studyInstanceUID - Study Instance UID (0020000D) to scope the search
     *
     * Supported query parameters (all optional):
     *   - SeriesInstanceUID  (0020000E)
     *   - Modality           (00080060)
     *   - SeriesNumber       (00200011)
     *   - SeriesDescription  (0008103E)
     *   - PerformedProcedureStepStartDate (00400244)
     *   - limit
     *   - offset
     *   - fuzzymatching
     *   - includefield
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: JSON array of series result objects (DICOM JSON model)
     *
     * Response (404 Not Found):
     *   If the specified study does not exist.
     *
     * @stub Query execution against storage backend not yet implemented.
     */
    router.get(
        "/studies/:studyInstanceUID/series",
        requireDicomJsonAccept(),
        async (req, res, next) => {
            try {
                const { studyInstanceUID } = req.params;

                // TODO: Extract and validate query parameters from req.query
                // TODO: Call storage.findSeries(studyInstanceUID, queryParams)
                //       This will throw NotFoundError if the study does not exist
                // TODO: Map results to DICOM JSON model
                // TODO: Return 200 with JSON array; return 204 No Content if results are empty
                next(
                    new NotImplementedError(
                        `QIDO-RS search for series in study ${studyInstanceUID} is not yet implemented`,
                    ),
                );
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
