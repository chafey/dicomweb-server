/**
 * @fileoverview Content negotiation middleware for DICOMweb services.
 * Validates Accept and Content-Type headers per the DICOMweb specification.
 * See DICOM PS3.18 for media type requirements.
 */

import { UnsupportedMediaTypeError, InvalidRequestError } from "../errors.js";

/**
 * Accepted media types for WADO-RS retrieve responses (multipart bulk data).
 */
export const WADO_RS_MULTIPART_TYPES = ["multipart/related", "*/*"];

/**
 * Accepted media types for WADO-RS / QIDO-RS metadata and search responses.
 */
export const DICOM_JSON_TYPES = [
    "application/dicom+json",
    "application/json",
    "*/*",
];

/**
 * Accepted Content-Type for STOW-RS requests (single DICOM P10 instance).
 */
export const STOW_RS_CONTENT_TYPES = ["application/dicom"];

/**
 * Parses a comma-separated Accept header into an array of media type strings,
 * stripping quality values (e.g. "text/html;q=0.9" → "text/html").
 *
 * @param {string} acceptHeader - Raw value of the Accept header
 * @returns {string[]} Array of accepted media types, lowercased
 */
export function parseAcceptHeader(acceptHeader) {
    if (!acceptHeader) return ["*/*"];
    return acceptHeader
        .split(",")
        .map((part) => part.split(";")[0].trim().toLowerCase())
        .filter(Boolean);
}

/**
 * Checks whether any of the client's accepted types overlap with the allowed set.
 *
 * @param {string[]} accepted - Parsed Accept header values
 * @param {string[]} allowed - Allowed media types for this endpoint
 * @returns {boolean}
 */
export function isAcceptable(accepted, allowed) {
    return accepted.some((type) => allowed.includes(type) || type === "*/*");
}

/**
 * Express middleware factory that validates the Accept header for QIDO-RS and
 * WADO-RS metadata endpoints, which must return application/dicom+json.
 *
 * @returns {import('express').RequestHandler}
 *
 * @example
 * router.get('/studies', requireDicomJsonAccept(), handler);
 */
export function requireDicomJsonAccept() {
    return (req, res, next) => {
        const accepted = parseAcceptHeader(req.headers["accept"]);
        if (!isAcceptable(accepted, DICOM_JSON_TYPES)) {
            return next(
                new UnsupportedMediaTypeError(
                    `Accept header must include one of: ${DICOM_JSON_TYPES.join(", ")}. Got: ${req.headers["accept"]}`,
                ),
            );
        }
        next();
    };
}

/**
 * Express middleware factory that validates the Accept header for WADO-RS bulk
 * data retrieval endpoints, which return multipart/related responses.
 *
 * @returns {import('express').RequestHandler}
 *
 * @example
 * router.get('/studies/:studyUID', requireMultipartAccept(), handler);
 */
export function requireMultipartAccept() {
    return (req, res, next) => {
        const accepted = parseAcceptHeader(req.headers["accept"]);
        if (!isAcceptable(accepted, WADO_RS_MULTIPART_TYPES)) {
            return next(
                new UnsupportedMediaTypeError(
                    `Accept header must include one of: ${WADO_RS_MULTIPART_TYPES.join(", ")}. Got: ${req.headers["accept"]}`,
                ),
            );
        }
        next();
    };
}

/**
 * Express middleware factory that validates the Content-Type header for
 * STOW-RS store requests, which must be application/dicom for single-instance
 * uploads.
 *
 * @returns {import('express').RequestHandler}
 *
 * @example
 * router.post('/studies/:studyInstanceUID', requireDicomContentType(), handler);
 */
export function requireDicomContentType() {
    return (req, res, next) => {
        const contentType = (req.headers["content-type"] || "").toLowerCase();
        const isValid = STOW_RS_CONTENT_TYPES.some((type) =>
            contentType.startsWith(type),
        );
        if (!isValid) {
            return next(
                new UnsupportedMediaTypeError(
                    `Content-Type must be application/dicom. Got: ${req.headers["content-type"]}`,
                ),
            );
        }
        next();
    };
}
