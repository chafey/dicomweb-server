#!/usr/bin/env node
/**
 * @fileoverview WADO-RS CLI — retrieves a single DICOM instance from a WADO-RS
 * server and prints the Patient Name, Patient ID, and Study Instance UID
 * extracted from the returned DICOM P10 file.
 *
 * The server responds with a multipart/related body. This CLI parses that
 * envelope to extract the raw DICOM bytes, then uses dicom-parser (via the
 * shared parseDicomAttributes utility) to read the attributes.
 *
 * Usage:
 *   node examples/wado-rs-cli.js <baseUrl> <studyUID> <seriesUID> <sopUID>
 *
 * Arguments:
 *   baseUrl    Base URL of the WADO-RS server, including the service prefix
 *              e.g. http://localhost:3000/wado
 *   studyUID   Study Instance UID  (0020,000D)
 *   seriesUID  Series Instance UID (0020,000E)
 *   sopUID     SOP Instance UID    (0008,0018)
 *
 * Options:
 *   --help, -h  Print this help message and exit
 *
 * Examples:
 *   node examples/wado-rs-cli.js http://localhost:3000/wado \
 *     1.2.3.4.5 1.2.3.4.5.1 1.2.3.4.5.1.1
 */

import { parseDicomAttributes } from "../src/lib/parseDicomAttributes.js";

// ── ANSI colour helpers ────────────────────────────────────────────────────────

const c = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    red: "\x1b[31m",
    cyan: "\x1b[36m",
    grey: "\x1b[90m",
};

const fail = (s) => `${c.red}✖${c.reset} ${s}`;
const info = (s) => `${c.cyan}ℹ${c.reset} ${s}`;
const dim = (s) => `${c.dim}${s}${c.reset}`;
const bold = (s) => `${c.bold}${s}${c.reset}`;

// ── Help text ─────────────────────────────────────────────────────────────────

const HELP = `
${bold("wado-rs-cli")} — retrieve a DICOM instance and print its key attributes

${bold("Usage:")}
  node examples/wado-rs-cli.js <baseUrl> <studyUID> <seriesUID> <sopUID>

${bold("Arguments:")}
  baseUrl    Base URL of the WADO-RS server (including service prefix)
             e.g. http://localhost:3000/wado
  studyUID   Study Instance UID  (0020,000D)
  seriesUID  Series Instance UID (0020,000E)
  sopUID     SOP Instance UID    (0008,0018)

${bold("Options:")}
  --help, -h  Show this help message

${bold("Example:")}
  node examples/wado-rs-cli.js http://localhost:3000/wado \\
    1.2.3.4.5 1.2.3.4.5.1 1.2.3.4.5.1.1
`.trim();

// ── Argument parsing ──────────────────────────────────────────────────────────

/**
 * @typedef {Object} CliArgs
 * @property {string} baseUrl   - Base URL of the WADO-RS server
 * @property {string} studyUID  - Study Instance UID
 * @property {string} seriesUID - Series Instance UID
 * @property {string} sopUID    - SOP Instance UID
 */

/**
 * Parses process.argv and returns structured CLI arguments.
 * Exits the process with a helpful message on invalid input.
 *
 * @returns {CliArgs}
 */
function parseArgs() {
    const args = process.argv.slice(2);

    if (args.includes("--help") || args.includes("-h")) {
        console.log(HELP);
        process.exit(0);
    }

    const positional = args.filter((a) => !a.startsWith("--"));

    if (positional.length < 4) {
        console.error(
            fail(
                "Four positional arguments are required: " +
                    "<baseUrl> <studyUID> <seriesUID> <sopUID>",
            ),
        );
        console.error(dim("Run with --help for usage information."));
        process.exit(1);
    }

    const [baseUrl, studyUID, seriesUID, sopUID] = positional;

    try {
        new URL(baseUrl);
    } catch {
        console.error(fail(`Invalid baseUrl: ${baseUrl}`));
        process.exit(1);
    }

    return {
        baseUrl: baseUrl.replace(/\/$/, ""),
        studyUID,
        seriesUID,
        sopUID,
    };
}

// ── Multipart response parser ─────────────────────────────────────────────────

/**
 * Extracts the `boundary` parameter value from a multipart/related
 * Content-Type header string.
 *
 * Handles both quoted (`boundary="abc"`) and unquoted (`boundary=abc`) forms.
 *
 * @param {string} contentType - Raw Content-Type header value
 * @returns {string} The boundary string
 * @throws {Error} If no boundary parameter is found
 */
function extractBoundary(contentType) {
    const match = contentType.match(/boundary="?([^";,\s]+)"?/i);
    if (!match) {
        throw new Error(
            `Cannot find boundary in Content-Type: ${contentType}`,
        );
    }
    return match[1];
}

/**
 * Parses a multipart/related response body and returns the raw bytes of the
 * first part (the DICOM P10 instance).
 *
 * Expected wire format:
 *   --<boundary>\r\n
 *   Content-Type: application/dicom\r\n
 *   \r\n
 *   <DICOM P10 bytes>
 *   \r\n
 *   --<boundary>--\r\n
 *
 * @param {Buffer} body     - Complete multipart response body as a Buffer
 * @param {string} boundary - MIME boundary string (without leading --)
 * @returns {Buffer} Raw DICOM P10 bytes for the first part
 * @throws {Error} If the expected multipart framing cannot be located
 */
function extractFirstPart(body, boundary) {
    // Locate the opening boundary line: --<boundary>\r\n
    const openingBoundary = Buffer.from(`--${boundary}\r\n`, "ascii");
    const partStart = body.indexOf(openingBoundary);
    if (partStart === -1) {
        throw new Error(
            `Opening boundary "--${boundary}" not found in response body`,
        );
    }

    // Locate the end of the part headers: \r\n\r\n
    const headerSeparator = Buffer.from("\r\n\r\n", "ascii");
    const headerEnd = body.indexOf(headerSeparator, partStart);
    if (headerEnd === -1) {
        throw new Error("Cannot find end of part headers (\\r\\n\\r\\n)");
    }

    // The part body starts immediately after the header separator
    const dataStart = headerEnd + headerSeparator.length;

    // Locate the closing boundary: \r\n--<boundary>--
    // The \r\n before the closing boundary is part of the MIME framing, not
    // part of the content, so we stop before it.
    const closingBoundary = Buffer.from(`\r\n--${boundary}--`, "ascii");
    const dataEnd = body.indexOf(closingBoundary, dataStart);
    if (dataEnd === -1) {
        throw new Error(
            `Closing boundary "--${boundary}--" not found in response body`,
        );
    }

    return body.subarray(dataStart, dataEnd);
}

// ── HTTP fetch ────────────────────────────────────────────────────────────────

/**
 * Fetches a single DICOM instance from the WADO-RS server and returns its
 * raw P10 bytes extracted from the multipart/related response.
 *
 * @param {string} baseUrl   - Base URL of the WADO-RS server
 * @param {string} studyUID  - Study Instance UID
 * @param {string} seriesUID - Series Instance UID
 * @param {string} sopUID    - SOP Instance UID
 * @returns {Promise<Buffer>} Raw DICOM P10 bytes
 * @throws {Error} On network failure, non-200 response, or malformed body
 */
async function fetchInstance(baseUrl, studyUID, seriesUID, sopUID) {
    const url =
        `${baseUrl}/studies/${studyUID}` +
        `/series/${seriesUID}` +
        `/instances/${sopUID}`;

    const response = await fetch(url, {
        method: "GET",
        headers: { Accept: "multipart/related" },
    });

    if (!response.ok) {
        let detail = "";
        try {
            const body = await response.json();
            detail = body.message ?? body.error ?? "";
        } catch {
            // ignore non-JSON error bodies
        }
        throw new Error(
            `Server returned HTTP ${response.status}` +
                (detail ? `: ${detail}` : ""),
        );
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/related")) {
        throw new Error(
            `Expected multipart/related response, got: ${contentType}`,
        );
    }

    const boundary = extractBoundary(contentType);
    const bodyBuffer = Buffer.from(await response.arrayBuffer());
    return extractFirstPart(bodyBuffer, boundary);
}

// ── Display ───────────────────────────────────────────────────────────────────

/**
 * Formats a raw DICOM PN string ("DOE^JOHN") into a readable form ("DOE, JOHN")
 * by replacing the first `^` with `, ` and trimming remaining `^` separators.
 *
 * @param {string|null} raw - Raw DICOM PN string or null
 * @returns {string}
 */
function formatPatientName(raw) {
    if (!raw) return "(unknown)";
    return raw.replace("^", ", ").replace(/\^/g, " ").trim();
}

/**
 * Prints the three requested attributes to stdout in a labelled format.
 *
 * @param {import('../src/lib/parseDicomAttributes.js').DicomStudyAttributes} attrs
 */
function printAttributes(attrs) {
    const nameWidth = "Study Instance UID".length;
    const sep = `  ${"─".repeat(nameWidth + 2 + 60)}`;

    console.log();
    console.log(sep);
    console.log(
        `  ${bold("Patient Name".padEnd(nameWidth))}  ` +
            `${c.green}${formatPatientName(attrs.patientName)}${c.reset}`,
    );
    console.log(
        `  ${bold("Patient ID".padEnd(nameWidth))}  ` +
            `${c.cyan}${attrs.patientID ?? "(unknown)"}${c.reset}`,
    );
    console.log(
        `  ${bold("Study Instance UID".padEnd(nameWidth))}  ` +
            `${c.grey}${attrs.studyInstanceUID}${c.reset}`,
    );
    console.log(sep);
    console.log();
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    const { baseUrl, studyUID, seriesUID, sopUID } = parseArgs();

    console.log();
    console.log(bold("WADO-RS CLI"));
    console.log(dim("─".repeat(60)));
    console.log(info(`Server : ${bold(baseUrl)}`));
    console.log(info(`Study  : ${dim(studyUID)}`));
    console.log(info(`Series : ${dim(seriesUID)}`));
    console.log(info(`SOP    : ${dim(sopUID)}`));
    console.log(dim("─".repeat(60)));
    console.log();

    // ── 1. Fetch the instance ──────────────────────────────────────────────────
    let dicomBuffer;
    try {
        dicomBuffer = await fetchInstance(baseUrl, studyUID, seriesUID, sopUID);
    } catch (err) {
        console.error(fail(`Fetch failed: ${err.message}`));
        console.error();
        process.exit(1);
    }

    console.log(
        info(`Received ${bold(String(dicomBuffer.length))} bytes of DICOM P10 data`),
    );

    // ── 2. Parse attributes ────────────────────────────────────────────────────
    let attrs;
    try {
        attrs = parseDicomAttributes(dicomBuffer);
    } catch (err) {
        console.error(fail(`DICOM parse failed: ${err.message}`));
        console.error();
        process.exit(1);
    }

    // ── 3. Print results ───────────────────────────────────────────────────────
    printAttributes(attrs);
}

main().catch((err) => {
    console.error(fail(`Unexpected error: ${err.message}`));
    console.error(err.stack);
    process.exit(1);
});
