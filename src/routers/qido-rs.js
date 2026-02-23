/**
 * @fileoverview QIDO-RS (Query based on ID for DICOM Objects) router.
 * Implements the DICOM PS3.18 QIDO-RS service for searching DICOM studies
 * and series via HTTP GET.
 *
 * Endpoints:
 *   GET /studies                           - Search for studies
 *   GET /studies/:studyInstanceUID/series  - Search series in a study
 */

import fs from "fs";
import path from "path";
import { Router } from "express";
import { requireDicomJsonAccept } from "../middleware/contentNegotiation.js";
import { NotImplementedError } from "../errors.js";
import { dicomRootFolder } from "../config.js";
import { scanStudies } from "../lib/scanStudies.js";
import { parseDicomAttributes } from "../lib/parseDicomAttributes.js";
import { toStudyDicomJson } from "../lib/toStudyDicomJson.js";

// ── QIDO query parameter → attribute name mapping ─────────────────────────────

/**
 * Maps lowercase QIDO-RS query parameter names to the attribute keys returned
 * by parseDicomAttributes(). Case-insensitive lookup is achieved by
 * lowercasing the incoming req.query keys before consulting this map.
 *
 * @type {Object<string, string>}
 */
const QIDO_PARAM_TO_ATTR = {
    patientid: "patientID",
    patientname: "patientName",
    studydate: "studyDate",
    studytime: "studyTime",
    accessionnumber: "accessionNumber",
    studyinstanceuid: "studyInstanceUID",
    studydescription: "studyDescription",
    modalitiesinstudy: "modalitiesInStudy",
};

// ── Query matching helpers ────────────────────────────────────────────────────

/**
 * Tests whether a single string attribute value satisfies a QIDO filter value.
 * Supports exact matching (default) and fuzzy substring matching.
 *
 * @param {string|null} attrValue   - The attribute value from the DICOM file
 * @param {string}      queryValue  - The value from the query parameter
 * @param {boolean}     fuzzy       - Whether to use substring matching
 * @returns {boolean}
 */
function matchesString(attrValue, queryValue, fuzzy) {
    if (attrValue === null || attrValue === undefined) return false;
    const attr = String(attrValue).toLowerCase();
    const query = String(queryValue).toLowerCase();
    return fuzzy ? attr.includes(query) : attr === query;
}

/**
 * Tests whether a DICOM date value satisfies a QIDO date filter.
 *
 * Supports two formats:
 *   - Exact:  "20240101"           → attr must equal that date
 *   - Range:  "20200101-20201231"  → attr must fall within [start, end]
 *   - Open start: "-20201231"      → attr must be ≤ end
 *   - Open end:   "20200101-"      → attr must be ≥ start
 *
 * Date strings are compared lexicographically, which is correct for the
 * YYYYMMDD format used by DICOM.
 *
 * @param {string|null} attrValue  - DICOM date string (YYYYMMDD) or null
 * @param {string}      queryValue - QIDO date filter string
 * @returns {boolean}
 */
function matchesDate(attrValue, queryValue) {
    if (attrValue === null || attrValue === undefined) return false;

    if (!queryValue.includes("-")) {
        // Exact match
        return attrValue === queryValue;
    }

    const [start, end] = queryValue.split("-");
    if (start && attrValue < start) return false;
    if (end && attrValue > end) return false;
    return true;
}

/**
 * Tests whether a ModalitiesInStudy value (string array) satisfies a QIDO
 * modality filter. The filter matches if the queried modality appears anywhere
 * in the study's modality list.
 *
 * @param {string[]} modalities  - Array of modality codes from the DICOM file
 * @param {string}   queryValue  - The modality code to look for
 * @returns {boolean}
 */
function matchesModality(modalities, queryValue) {
    if (!Array.isArray(modalities) || modalities.length === 0) return false;
    const query = queryValue.toUpperCase();
    return modalities.some((m) => m.toUpperCase() === query);
}

/**
 * Tests whether a parsed study attributes object satisfies all active QIDO
 * filter parameters.
 *
 * @param {import('../lib/parseDicomAttributes.js').DicomStudyAttributes} attrs
 * @param {Object<string, string>} filters  - Map of attrName → queryValue
 * @param {boolean}                fuzzy    - Enable fuzzy string matching
 * @returns {boolean}
 */
function matchesFilters(attrs, filters, fuzzy) {
    for (const [attrName, queryValue] of Object.entries(filters)) {
        if (attrName === "studyDate") {
            if (!matchesDate(attrs.studyDate, queryValue)) return false;
            continue;
        }

        if (attrName === "modalitiesInStudy") {
            if (!matchesModality(attrs.modalitiesInStudy, queryValue))
                return false;
            continue;
        }

        // All other attributes are plain string comparisons
        if (!matchesString(attrs[attrName], queryValue, fuzzy)) return false;
    }
    return true;
}

// ── Router factory ─────────────────────────────────────────────────────────────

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
 * app.use('/qido', createQidoRsRouter(new MemoryBackend()));
 */
export function createQidoRsRouter(storage) {
    const router = Router();

    /**
     * GET /studies
     *
     * Search for studies matching the given query parameters by scanning the
     * DICOM storage directory. For each study directory one representative DICOM
     * file is read to extract study-level attributes; those attributes are then
     * filtered, paginated, and serialised to the DICOM JSON model.
     *
     * Supported query parameters (all optional):
     *   - PatientID           (0010,0020)
     *   - PatientName         (0010,0010)
     *   - StudyDate           (0008,0020) — exact (YYYYMMDD) or range (START-END)
     *   - StudyTime           (0008,0030)
     *   - AccessionNumber     (0008,0050)
     *   - StudyInstanceUID    (0020,000D)
     *   - StudyDescription    (0008,1030)
     *   - ModalitiesInStudy   (0008,0061)
     *   - limit               — maximum number of results
     *   - offset              — number of results to skip (default: 0)
     *   - fuzzymatching       — 'true' to enable fuzzy patient name matching
     *
     * Response (200 OK):
     *   Content-Type: application/dicom+json
     *   Body: JSON array of study result objects in the DICOM JSON model.
     *         Returns an empty array when no studies match.
     */
    router.get("/studies", requireDicomJsonAccept(), async (req, res, next) => {
        try {
            // ── 1. Parse query parameters ─────────────────────────────────────
            const {
                limit,
                offset = 0,
                fuzzymatching,
                includefield, // noted but not yet applied
                ...rawFilters
            } = req.query;

            const fuzzy = String(fuzzymatching).toLowerCase() === "true";

            // Map incoming query param names (case-insensitive) → attribute names
            const filters = {};
            for (const [key, value] of Object.entries(rawFilters)) {
                const attrName = QIDO_PARAM_TO_ATTR[key.toLowerCase()];
                if (attrName && value !== undefined && value !== "") {
                    filters[attrName] = value;
                }
            }

            // ── 2. Scan the storage directory for study entries ────────────────
            const studyEntries = await scanStudies(dicomRootFolder);

            // ── 3. Parse, filter, and collect matching results ─────────────────
            const matched = [];

            for (const { studyInstanceUID, filePath } of studyEntries) {
                let buffer;
                try {
                    buffer = await fs.promises.readFile(filePath);
                } catch (err) {
                    console.error(
                        `[QIDO-RS] Cannot read file ${filePath} for study ` +
                            `${studyInstanceUID}: ${err.message}`,
                    );
                    continue;
                }

                let attrs;
                try {
                    attrs = parseDicomAttributes(buffer);
                } catch (err) {
                    console.error(
                        `[QIDO-RS] Cannot parse DICOM attributes from ` +
                            `${filePath}: ${err.message}`,
                    );
                    continue;
                }

                if (matchesFilters(attrs, filters, fuzzy)) {
                    matched.push(attrs);
                }
            }

            // ── 4. Paginate ───────────────────────────────────────────────────
            const start = Number(offset);
            const end = limit !== undefined ? start + Number(limit) : undefined;
            const page = matched.slice(start, end);

            // ── 5. Serialise to DICOM JSON and respond ────────────────────────
            const body = page.map(toStudyDicomJson);

            res.status(200)
                .set("Content-Type", "application/dicom+json")
                .json(body);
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
