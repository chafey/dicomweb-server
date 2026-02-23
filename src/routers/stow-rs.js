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
import { parseMultipartRelated } from "../lib/parseMultipart.js";
import { parseDicomUids } from "../lib/parseDicomUids.js";
import { storeDicomFile } from "../lib/storeDicomFile.js";
import { InvalidRequestError } from "../errors.js";

// ── DICOM PS3.18 failure reason codes ─────────────────────────────────────────

/** The instance does not belong to the study specified in the request URL. */
const FAILURE_MISMATCH = 0xa900;

/** The received data could not be parsed as a DICOM P10 object. */
const FAILURE_CANNOT_UNDERSTAND = 0xc000;

// ── Response builder ───────────────────────────────────────────────────────────

/**
 * Builds a DICOM PS3.18 store response object in DICOM JSON format.
 *
 * @param {Array<{sopClassUID: string, sopInstanceUID: string}>} succeeded
 * @param {Array<{sopClassUID?: string, sopInstanceUID?: string, reason: number, message: string}>} failed
 * @returns {Object} DICOM JSON store response
 */
function buildStoreResponse(succeeded, failed) {
    const response = {};

    if (succeeded.length > 0) {
        // (0008,1199) ReferencedSOPSequence
        response["00081199"] = {
            vr: "SQ",
            Value: succeeded.map(({ sopClassUID, sopInstanceUID }) => ({
                "00081150": { vr: "UI", Value: [sopClassUID] }, // ReferencedSOPClassUID
                "00081155": { vr: "UI", Value: [sopInstanceUID] }, // ReferencedSOPInstanceUID
            })),
        };
    }

    if (failed.length > 0) {
        // (0008,1198) FailedSOPSequence
        response["00081198"] = {
            vr: "SQ",
            Value: failed.map(({ sopClassUID, sopInstanceUID, reason }) => {
                const item = {
                    "00081197": { vr: "US", Value: [reason] }, // FailureReason
                };
                if (sopClassUID)
                    item["00081150"] = { vr: "UI", Value: [sopClassUID] };
                if (sopInstanceUID)
                    item["00081155"] = { vr: "UI", Value: [sopInstanceUID] };
                return item;
            }),
        };
    }

    return response;
}

// ── Router factory ─────────────────────────────────────────────────────────────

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
     *
     * For each part in the multipart/related body:
     *   1. Parse the DICOM P10 bytes to extract UIDs
     *   2. Verify the Study Instance UID matches the path parameter
     *   3. Write the raw bytes to:
     *        {dicomRootFolder}/{studyInstanceUID}/{seriesInstanceUID}/{sopInstanceUID}
     *
     * Instances that fail parsing or UID validation are recorded in the
     * FailedSOPSequence of the response rather than causing a 4xx/5xx error,
     * per the DICOM PS3.18 STOW-RS specification.
     *
     * Request:
     *   Content-Type: multipart/related; type="application/dicom"; boundary=<boundary>
     *   Body: one or more DICOM P10 instances as multipart parts
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: DICOM PS3.18 store response with ReferencedSOPSequence and/or
     *         FailedSOPSequence populated from results
     *
     * Response (400 Bad Request):
     *   If the multipart body contains no parseable parts.
     */
    router.post(
        "/studies/:studyInstanceUID",
        requireMultipartContentType(),
        async (req, res, next) => {
            try {
                const { studyInstanceUID } = req.params;

                // ── 1. Parse all DICOM parts out of the multipart body ──────────────
                const parts = await parseMultipartRelated(req);

                if (parts.length === 0) {
                    return next(
                        new InvalidRequestError(
                            "Multipart body contained no DICOM parts",
                        ),
                    );
                }

                const succeeded = [];
                const failed = [];

                // ── 2. Process each part ─────────────────────────────────────────────
                for (const buffer of parts) {
                    // 2a. Extract UIDs from the DICOM header
                    let uids;
                    try {
                        uids = parseDicomUids(buffer);
                    } catch (err) {
                        console.error(
                            `[STOW-RS] Failed to parse DICOM part: ${err.message}`,
                        );
                        failed.push({
                            reason: FAILURE_CANNOT_UNDERSTAND,
                            message: err.message,
                        });
                        continue;
                    }

                    const {
                        studyInstanceUID: fileStudyUID,
                        seriesInstanceUID,
                        sopInstanceUID,
                        sopClassUID,
                    } = uids;

                    // 2b. Verify the Study Instance UID matches the path parameter
                    if (fileStudyUID !== studyInstanceUID) {
                        console.error(
                            `[STOW-RS] Study UID mismatch: expected ${studyInstanceUID}, got ${fileStudyUID}`,
                        );
                        failed.push({
                            sopClassUID,
                            sopInstanceUID,
                            reason: FAILURE_MISMATCH,
                            message: `Study Instance UID mismatch: expected ${studyInstanceUID}, got ${fileStudyUID}`,
                        });
                        continue;
                    }

                    // 2c. Write the DICOM file to disk
                    try {
                        const { filePath } = await storeDicomFile(buffer, {
                            studyInstanceUID,
                            seriesInstanceUID,
                            sopInstanceUID,
                        });
                        console.log(`[STOW-RS] Stored instance at ${filePath}`);
                    } catch (err) {
                        // File system errors are not recoverable per-instance — propagate
                        return next(err);
                    }

                    succeeded.push({ sopClassUID, sopInstanceUID });
                }

                // ── 3. Return DICOM PS3.18 store response ────────────────────────────
                res.status(200)
                    .set("Content-Type", "application/dicom+json")
                    .json(buildStoreResponse(succeeded, failed));
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
