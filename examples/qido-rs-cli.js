#!/usr/bin/env node
/**
 * @fileoverview QIDO-RS CLI — queries the GET /studies endpoint of a DICOMweb
 * QIDO-RS server and prints the Patient Name, Patient ID, and Study Instance
 * UID for each study returned.
 *
 * Usage:
 *   node examples/qido-rs-cli.js <baseUrl> [options]
 *
 * Arguments:
 *   baseUrl      Base URL of the QIDO-RS server, including the service prefix
 *                e.g. http://localhost:3000/qido
 *
 * Options:
 *   --patient-id <value>      Filter by Patient ID (exact, unless --fuzzy)
 *   --patient-name <value>    Filter by Patient Name (exact, unless --fuzzy)
 *   --study-date <value>      Filter by Study Date — exact (YYYYMMDD) or
 *                             range (YYYYMMDD-YYYYMMDD)
 *   --accession <value>       Filter by Accession Number
 *   --study-uid <value>       Filter by Study Instance UID
 *   --modality <value>        Filter by Modalities In Study
 *   --limit <n>               Maximum number of results to return
 *   --offset <n>              Number of results to skip (default: 0)
 *   --fuzzy                   Enable fuzzy (substring) matching
 *   --help, -h                Print this help message and exit
 *
 * Examples:
 *   node examples/qido-rs-cli.js http://localhost:3000/qido
 *   node examples/qido-rs-cli.js http://localhost:3000/qido --patient-id P001
 *   node examples/qido-rs-cli.js http://localhost:3000/qido --patient-name DOE --fuzzy
 *   node examples/qido-rs-cli.js http://localhost:3000/qido --study-date 20240101-20241231
 *   node examples/qido-rs-cli.js http://localhost:3000/qido --modality CT --limit 10
 */

// ── ANSI colour helpers ────────────────────────────────────────────────────────

const c = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    red: "\x1b[31m",
    cyan: "\x1b[36m",
    magenta: "\x1b[35m",
    grey: "\x1b[90m",
};

const fail = (s) => `${c.red}✖${c.reset} ${s}`;
const info = (s) => `${c.cyan}ℹ${c.reset} ${s}`;
const dim = (s) => `${c.dim}${s}${c.reset}`;
const bold = (s) => `${c.bold}${s}${c.reset}`;

// ── Help text ─────────────────────────────────────────────────────────────────

const HELP = `
${bold("qido-rs-cli")} — query studies from a QIDO-RS server

${bold("Usage:")}
  node examples/qido-rs-cli.js <baseUrl> [options]

${bold("Arguments:")}
  baseUrl               Base URL of the QIDO-RS server (including service prefix)
                        e.g. http://localhost:3000/qido

${bold("Options:")}
  --patient-id <value>  Filter by Patient ID
  --patient-name <val>  Filter by Patient Name
  --study-date <value>  Filter by Study Date (YYYYMMDD or YYYYMMDD-YYYYMMDD)
  --accession <value>   Filter by Accession Number
  --study-uid <value>   Filter by Study Instance UID
  --modality <value>    Filter by Modalities In Study
  --limit <n>           Maximum number of results
  --offset <n>          Number of results to skip (default: 0)
  --fuzzy               Enable fuzzy (substring) matching
  --help, -h            Show this help message

${bold("Examples:")}
  node examples/qido-rs-cli.js http://localhost:3000/qido
  node examples/qido-rs-cli.js http://localhost:3000/qido --patient-id P001
  node examples/qido-rs-cli.js http://localhost:3000/qido --patient-name DOE --fuzzy
  node examples/qido-rs-cli.js http://localhost:3000/qido --study-date 20240101-20241231
  node examples/qido-rs-cli.js http://localhost:3000/qido --modality CT --limit 10
`.trim();

// ── Argument parsing ──────────────────────────────────────────────────────────

/**
 * @typedef {Object} CliArgs
 * @property {string}      baseUrl     - Base URL of the QIDO-RS server
 * @property {Object}      filters     - QIDO query parameters to send
 * @property {number|null} limit       - Maximum results (null = no limit)
 * @property {number}      offset      - Results to skip
 * @property {boolean}     fuzzy       - Enable fuzzy matching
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
    const flags = args.filter((a) => a.startsWith("--"));

    if (positional.length < 1) {
        console.error(fail("A positional argument is required: <baseUrl>"));
        console.error(dim("Run with --help for usage information."));
        process.exit(1);
    }

    const [baseUrl] = positional;

    try {
        new URL(baseUrl);
    } catch {
        console.error(fail(`Invalid baseUrl: ${baseUrl}`));
        process.exit(1);
    }

    // Parse key-value flags of the form --flag value
    const parsed = {};
    for (let i = 0; i < flags.length; i++) {
        const flag = flags[i];
        // Boolean flags
        if (flag === "--fuzzy") {
            parsed.fuzzy = true;
            continue;
        }
        // Value flags — next element is the value
        const valueFlags = [
            "--patient-id",
            "--patient-name",
            "--study-date",
            "--accession",
            "--study-uid",
            "--modality",
            "--limit",
            "--offset",
        ];
        if (valueFlags.includes(flag)) {
            const next = flags[i + 1];
            if (!next || next.startsWith("--")) {
                console.error(fail(`Flag ${flag} requires a value.`));
                process.exit(1);
            }
            parsed[flag] = next;
            i++; // consume the value token
        }
    }

    // Build QIDO filter params
    const filters = {};
    if (parsed["--patient-id"])    filters.PatientID          = parsed["--patient-id"];
    if (parsed["--patient-name"])  filters.PatientName        = parsed["--patient-name"];
    if (parsed["--study-date"])    filters.StudyDate          = parsed["--study-date"];
    if (parsed["--accession"])     filters.AccessionNumber    = parsed["--accession"];
    if (parsed["--study-uid"])     filters.StudyInstanceUID   = parsed["--study-uid"];
    if (parsed["--modality"])      filters.ModalitiesInStudy  = parsed["--modality"];

    const limit  = parsed["--limit"]  !== undefined ? Number(parsed["--limit"])  : null;
    const offset = parsed["--offset"] !== undefined ? Number(parsed["--offset"]) : 0;

    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
        console.error(fail(`--limit must be a positive integer. Got: ${parsed["--limit"]}`));
        process.exit(1);
    }
    if (!Number.isInteger(offset) || offset < 0) {
        console.error(fail(`--offset must be a non-negative integer. Got: ${parsed["--offset"]}`));
        process.exit(1);
    }

    return {
        baseUrl: baseUrl.replace(/\/$/, ""),
        filters,
        limit,
        offset,
        fuzzy: parsed.fuzzy === true,
    };
}

// ── DICOM JSON helpers ────────────────────────────────────────────────────────

/**
 * Extracts the first scalar string value from a DICOM JSON attribute object.
 * Returns the fallback string if the attribute is absent or has an empty Value.
 *
 * @param {Object|undefined} tag      - DICOM JSON attribute (e.g. { vr: 'LO', Value: ['P001'] })
 * @param {string}           fallback - Value to return when the tag is missing
 * @returns {string}
 */
function tagString(tag, fallback = "(unknown)") {
    if (!tag || !Array.isArray(tag.Value) || tag.Value.length === 0) {
        return fallback;
    }
    const first = tag.Value[0];
    // PN tags are objects like { Alphabetic: 'DOE^JOHN' }
    if (typeof first === "object" && first !== null) {
        return first.Alphabetic ?? first.Ideographic ?? first.Phonetic ?? fallback;
    }
    return String(first);
}

/**
 * Formats a raw DICOM PN string ("DOE^JOHN") into a human-readable form
 * ("DOE, JOHN") by replacing the first caret with ", ".
 *
 * @param {string} raw - Raw DICOM PN Alphabetic string
 * @returns {string}
 */
function formatPatientName(raw) {
    if (!raw || raw === "(unknown)") return raw;
    return raw.replace("^", ", ").replace(/\^/g, " ").trim();
}

// ── HTTP query ────────────────────────────────────────────────────────────────

/**
 * Queries the QIDO-RS GET /studies endpoint and returns the parsed JSON array.
 *
 * @param {string}      baseUrl - Base URL of the QIDO-RS server
 * @param {Object}      params  - QIDO query parameters to append as query string
 * @returns {Promise<Object[]>} Array of DICOM JSON study objects
 * @throws {Error} On network failure, non-200 response, or non-JSON body
 */
async function queryStudies(baseUrl, params) {
    const url = new URL(`${baseUrl}/studies`);
    for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
    }

    const response = await fetch(url.toString(), {
        method: "GET",
        headers: { Accept: "application/dicom+json" },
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
            `Server returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        );
    }

    let body;
    try {
        body = await response.json();
    } catch {
        throw new Error("Server returned a non-JSON response body");
    }

    if (!Array.isArray(body)) {
        throw new Error(
            `Expected a JSON array from the server, got: ${typeof body}`,
        );
    }

    return body;
}

// ── Display ───────────────────────────────────────────────────────────────────

/**
 * Prints a formatted table of study results to stdout.
 *
 * @param {Object[]} studies - Array of DICOM JSON study objects
 */
function printStudies(studies) {
    if (studies.length === 0) {
        console.log(dim("  No studies found."));
        return;
    }

    // DICOM JSON tag keys for the three fields we care about
    //   (0010,0010) PatientName
    //   (0010,0020) PatientID
    //   (0020,000D) StudyInstanceUID
    const COL_NAME  = "Patient Name";
    const COL_ID    = "Patient ID";
    const COL_UID   = "Study Instance UID";

    const rows = studies.map((study) => ({
        name: formatPatientName(tagString(study["00100010"], "(no name)")),
        id:   tagString(study["00100020"], "(no id)"),
        uid:  tagString(study["0020000D"], "(no uid)"),
    }));

    // Calculate column widths (minimum = header width)
    const nameWidth = Math.max(COL_NAME.length, ...rows.map((r) => r.name.length));
    const idWidth   = Math.max(COL_ID.length,   ...rows.map((r) => r.id.length));
    const uidWidth  = Math.max(COL_UID.length,  ...rows.map((r) => r.uid.length));

    const pad = (s, n) => s.padEnd(n);
    const sep = `  ${"─".repeat(nameWidth + idWidth + uidWidth + 6)}`;

    // Header
    console.log();
    console.log(sep);
    console.log(
        `  ${bold(pad(COL_NAME, nameWidth))}  ` +
        `${bold(pad(COL_ID, idWidth))}  ` +
        `${bold(pad(COL_UID, uidWidth))}`,
    );
    console.log(sep);

    // Rows
    for (const { name, id, uid } of rows) {
        console.log(
            `  ${c.green}${pad(name, nameWidth)}${c.reset}  ` +
            `${c.cyan}${pad(id, idWidth)}${c.reset}  ` +
            `${c.grey}${uid}${c.reset}`,
        );
    }

    console.log(sep);
    console.log();
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    const { baseUrl, filters, limit, offset, fuzzy } = parseArgs();

    // Build the full query params object to send
    const queryParams = { ...filters };
    if (fuzzy)        queryParams.fuzzymatching = "true";
    if (limit !== null) queryParams.limit = String(limit);
    if (offset > 0)   queryParams.offset = String(offset);

    // Print header
    console.log();
    console.log(bold("QIDO-RS CLI"));
    console.log(dim("─".repeat(60)));
    console.log(info(`Server : ${bold(baseUrl)}`));

    const filterEntries = Object.entries(filters);
    if (filterEntries.length > 0) {
        for (const [key, value] of filterEntries) {
            console.log(info(`Filter : ${c.cyan}${key}${c.reset} = ${bold(value)}`));
        }
    }
    if (fuzzy)          console.log(info("Fuzzy matching enabled"));
    if (limit !== null) console.log(info(`Limit  : ${bold(String(limit))}`));
    if (offset > 0)     console.log(info(`Offset : ${bold(String(offset))}`));

    console.log(dim("─".repeat(60)));

    // Query
    let studies;
    try {
        studies = await queryStudies(baseUrl, queryParams);
    } catch (err) {
        console.error();
        console.error(fail(`Query failed: ${err.message}`));
        console.error();
        process.exit(1);
    }

    // Print results
    const count = studies.length;
    console.log(info(`${bold(String(count))} study(ies) returned`));

    printStudies(studies);
}

main().catch((err) => {
    console.error(fail(`Unexpected error: ${err.message}`));
    console.error(err.stack);
    process.exit(1);
});
