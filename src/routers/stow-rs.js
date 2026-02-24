/**
 * @fileoverview STOW-RS (Store Over the Web) router.
 * Implements the DICOM PS3.18 STOW-RS service for storing a single DICOM
 * instance via HTTP POST with a raw application/dicom request body.
 *
 * Endpoints:
 *   POST /studies/:studyInstanceUID  - Store a single instance scoped to a study
 */

import express, { Router } from "express";
import { requireDicomContentType } from "../middleware/contentNegotiation.js";
import { parseDicomUids } from "../lib/parseDicomUids.js";
import { storeDicomFile } from "../lib/storeDicomFile.js";
import { deidentify } from "../lib/deidentify.js";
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
 * app.use('/stow', createStowRsRouter(new MemoryBackend()));
 */
export function createStowRsRouter(storage) {
    const router = Router();

    /**
     * POST /studies/:studyInstanceUID
     *
     * Store a single DICOM instance scoped to a specific study.
     *
     *   1. Read the raw application/dicom body as a Buffer
     *   2. Parse the DICOM P10 bytes to extract UIDs
     *   3. Verify the Study Instance UID matches the path parameter
     *   4. Write the raw bytes to:
     *        {dicomRootFolder}/{studyInstanceUID}/{seriesInstanceUID}/{sopInstanceUID}
     *
     * Request:
     *   Content-Type: application/dicom
     *   Body: a single DICOM P10 instance as raw bytes
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: DICOM PS3.18 store response with ReferencedSOPSequence (success)
     *         or FailedSOPSequence (parse error / UID mismatch)
     *
     * Response (400 Bad Request):
     *   If the request body is empty.
     *
     * Response (415 Unsupported Media Type):
     *   If the Content-Type is not application/dicom.
     */
    router.post(
        "/studies/:studyInstanceUID",
        requireDicomContentType(),
        express.raw({ type: "application/dicom", limit: "500mb" }),
        async (req, res, next) => {
            try {
                const { studyInstanceUID } = req.params;
                const buffer = req.body;

                // ── 1. Reject empty bodies ──────────────────────────────────────────
                if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                    return next(
                        new InvalidRequestError(
                            "Request body is empty — a single DICOM P10 instance is required",
                        ),
                    );
                }

                // ── 2. Parse UIDs from the DICOM header ─────────────────────────────
                let uids;
                try {
                    uids = parseDicomUids(buffer);
                } catch (err) {
                    console.error(
                        `[STOW-RS] Failed to parse DICOM body: ${err.message}`,
                    );
                    return res
                        .status(200)
                        .set("Content-Type", "application/dicom+json")
                        .json(
                            buildStoreResponse(
                                [],
                                [
                                    {
                                        reason: FAILURE_CANNOT_UNDERSTAND,
                                        message: err.message,
                                    },
                                ],
                            ),
                        );
                }

                let {
                    studyInstanceUID: fileStudyUID,
                    seriesInstanceUID,
                    sopInstanceUID,
                    sopClassUID,
                } = uids;

                // ── 2b. De-identify if requested ─────────────────────────────────────
                let storeBuffer = buffer;
                const shouldDeidentify = req.query.deidentify === "true";

                if (shouldDeidentify) {
                    try {
                        const profile = req.query.profile || "basic";
                        const result = deidentify(buffer, { profile });
                        storeBuffer = result.buffer;

                        // Update UIDs to match the remapped values
                        if (result.newUids.StudyInstanceUID) {
                            fileStudyUID = result.newUids.StudyInstanceUID;
                        }
                        if (result.newUids.SeriesInstanceUID) {
                            seriesInstanceUID = result.newUids.SeriesInstanceUID;
                        }
                        if (result.newUids.SOPInstanceUID) {
                            sopInstanceUID = result.newUids.SOPInstanceUID;
                        }

                        console.log(
                            `[STOW-RS] De-identified instance with profile "${profile}" (${result.auditLog.length} modifications)`,
                        );
                    } catch (err) {
                        console.error(
                            `[STOW-RS] De-identification failed: ${err.message}`,
                        );
                        return res
                            .status(200)
                            .set("Content-Type", "application/dicom+json")
                            .json(
                                buildStoreResponse(
                                    [],
                                    [
                                        {
                                            sopClassUID,
                                            sopInstanceUID,
                                            reason: FAILURE_CANNOT_UNDERSTAND,
                                            message: err.message,
                                        },
                                    ],
                                ),
                            );
                    }
                }

                // ── 3. Verify the Study Instance UID matches the path parameter ─────
                // Skip mismatch check when de-identifying — remapped UIDs won't match the path
                if (!shouldDeidentify && fileStudyUID !== studyInstanceUID) {
                    console.error(
                        `[STOW-RS] Study UID mismatch: expected ${studyInstanceUID}, got ${fileStudyUID}`,
                    );
                    return res
                        .status(200)
                        .set("Content-Type", "application/dicom+json")
                        .json(
                            buildStoreResponse(
                                [],
                                [
                                    {
                                        sopClassUID,
                                        sopInstanceUID,
                                        reason: FAILURE_MISMATCH,
                                        message: `Study Instance UID mismatch: expected ${studyInstanceUID}, got ${fileStudyUID}`,
                                    },
                                ],
                            ),
                        );
                }

                // ── 4. Write the DICOM file to disk ─────────────────────────────────
                const storeStudyUID = shouldDeidentify ? fileStudyUID : studyInstanceUID;
                try {
                    const { filePath } = await storeDicomFile(storeBuffer, {
                        studyInstanceUID: storeStudyUID,
                        seriesInstanceUID,
                        sopInstanceUID,
                    });
                    console.log(`[STOW-RS] Stored instance at ${filePath}`);
                } catch (err) {
                    return next(err);
                }

                // ── 5. Return DICOM PS3.18 store response ────────────────────────────
                return res
                    .status(200)
                    .set("Content-Type", "application/dicom+json")
                    .json(
                        buildStoreResponse(
                            [{ sopClassUID, sopInstanceUID }],
                            [],
                        ),
                    );
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
