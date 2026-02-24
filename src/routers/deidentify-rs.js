/**
 * @fileoverview Standalone de-identification router.
 * Receives a raw DICOM P10 instance, de-identifies it, and returns the
 * cleaned buffer.
 *
 * Endpoints:
 *   POST /instances  - De-identify a single DICOM instance
 */

import express, { Router } from "express";
import { requireDicomContentType } from "../middleware/contentNegotiation.js";
import { deidentify } from "../lib/deidentify.js";
import { InvalidRequestError } from "../errors.js";

/**
 * Builds and returns the de-identification Express router.
 *
 * @returns {Router} Configured Express router
 */
export function createDeidentifyRouter() {
    const router = Router();

    /**
     * POST /instances
     *
     * De-identify a single DICOM P10 instance.
     *
     * Query parameters:
     *   - profile (string): De-identification profile (default: 'basic')
     *   - remapUids (string): 'true' or 'false' (default: 'true')
     *
     * Request:
     *   Content-Type: application/dicom
     *   Body: raw DICOM P10 bytes
     *
     * Response (200 OK):
     *   Content-Type: application/dicom
     *   Headers: X-Deidentify-Profile, X-Deidentify-Modifications-Count
     *   Body: de-identified DICOM P10 bytes
     */
    router.post(
        "/instances",
        requireDicomContentType(),
        express.raw({ type: "application/dicom", limit: "500mb" }),
        async (req, res, next) => {
            try {
                const buffer = req.body;

                if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
                    return next(
                        new InvalidRequestError(
                            "Request body is empty — a single DICOM P10 instance is required",
                        ),
                    );
                }

                const profile = req.query.profile || "basic";
                const remapUids = req.query.remapUids !== "false";

                const result = deidentify(buffer, { profile, remapUids });

                res.status(200)
                    .set("Content-Type", "application/dicom")
                    .set("X-Deidentify-Profile", profile)
                    .set(
                        "X-Deidentify-Modifications-Count",
                        String(result.auditLog.length),
                    )
                    .send(result.buffer);
            } catch (err) {
                next(err);
            }
        },
    );

    return router;
}
