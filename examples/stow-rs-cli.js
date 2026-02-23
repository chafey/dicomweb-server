#!/usr/bin/env node
/**
 * @fileoverview STOW-RS CLI — uploads DICOM P10 files from a local directory
 * to a DICOMweb STOW-RS server one instance at a time.
 *
 * Each DICOM file is uploaded as a separate HTTP POST request with
 * Content-Type: application/dicom. The Study Instance UID is parsed from the
 * file header and used to build the endpoint URL:
 *   POST {baseUrl}/studies/{studyInstanceUID}
 *
 * Usage:
 *   node examples/stow-rs-cli.js <baseUrl> <directory> [options]
 *
 * Arguments:
 *   baseUrl      Base URL of the STOW-RS server, including the service prefix
 *                e.g. http://localhost:3000/stow
 *   directory    Path to a directory containing DICOM P10 files
 *
 * Options:
 *   --recursive  Scan the directory recursively (default: top-level only)
 *   --dry-run    Parse files without sending any HTTP requests
 *   --help, -h   Print this help message and exit
 *
 * Examples:
 *   node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files
 *   node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files --recursive
 *   node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files --dry-run
 */

import fs from "fs";
import path from "path";
import { parseDicomUids } from "../src/lib/parseDicomUids.js";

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

const ok = (s) => `${c.green}✔${c.reset} ${s}`;
const warn = (s) => `${c.yellow}⚠${c.reset} ${s}`;
const fail = (s) => `${c.red}✖${c.reset} ${s}`;
const info = (s) => `${c.cyan}ℹ${c.reset} ${s}`;
const dim = (s) => `${c.dim}${s}${c.reset}`;
const bold = (s) => `${c.bold}${s}${c.reset}`;

// ── Help text ─────────────────────────────────────────────────────────────────

const HELP = `
${bold("stow-rs-cli")} — upload DICOM P10 files to a STOW-RS endpoint

${bold("Usage:")}
  node examples/stow-rs-cli.js <baseUrl> <directory> [options]

${bold("Arguments:")}
  baseUrl      Base URL of the STOW-RS server (including service prefix)
               e.g. http://localhost:3000/stow
  directory    Path to a directory containing DICOM P10 files

${bold("Options:")}
  --recursive  Scan directory recursively (default: top-level only)
  --dry-run    Parse files without sending HTTP requests
  --help, -h   Show this help message

${bold("Examples:")}
  node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files
  node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files --recursive
  node examples/stow-rs-cli.js http://localhost:3000/stow ./dicom-files --dry-run
`.trim();

// ── Argument parsing ──────────────────────────────────────────────────────────

/**
 * @typedef {Object} CliArgs
 * @property {string}  baseUrl    - Base URL of the STOW-RS server
 * @property {string}  directory  - Resolved path to the directory of DICOM files
 * @property {boolean} recursive  - Whether to scan subdirectories
 * @property {boolean} dryRun     - Whether to skip the actual HTTP upload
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

    const flags = new Set(args.filter((a) => a.startsWith("--")));
    const positional = args.filter((a) => !a.startsWith("--"));

    if (positional.length < 2) {
        console.error(
            fail(
                "Two positional arguments are required: <baseUrl> <directory>",
            ),
        );
        console.error(dim("Run with --help for usage information."));
        process.exit(1);
    }

    const [baseUrl, directory] = positional;

    try {
        new URL(baseUrl);
    } catch {
        console.error(fail(`Invalid baseUrl: ${baseUrl}`));
        process.exit(1);
    }

    if (!fs.existsSync(directory)) {
        console.error(fail(`Directory does not exist: ${directory}`));
        process.exit(1);
    }

    if (!fs.statSync(directory).isDirectory()) {
        console.error(fail(`Path is not a directory: ${directory}`));
        process.exit(1);
    }

    return {
        baseUrl: baseUrl.replace(/\/$/, ""),
        directory: path.resolve(directory),
        recursive: flags.has("--recursive"),
        dryRun: flags.has("--dry-run"),
    };
}

// ── File discovery ────────────────────────────────────────────────────────────

/**
 * Returns the absolute paths of all regular files within a directory.
 * Optionally recurses into subdirectories.
 *
 * @param {string}  dir       - Absolute path of the directory to scan
 * @param {boolean} recursive - Whether to descend into subdirectories
 * @returns {string[]} Sorted list of absolute file paths
 */
function collectFiles(dir, recursive) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (recursive) files.push(...collectFiles(fullPath, recursive));
        } else if (entry.isFile()) {
            files.push(fullPath);
        }
    }

    return files.sort();
}

// ── HTTP upload ───────────────────────────────────────────────────────────────

/**
 * @typedef {Object} UploadResult
 * @property {boolean}  success          - Whether the instance was stored
 * @property {string}   sopInstanceUID   - SOP Instance UID of the uploaded file
 * @property {number}   status           - HTTP response status code
 * @property {number}  [failureReason]   - DICOM failure reason code (if failed)
 */

/**
 * POSTs a single DICOM P10 buffer to the STOW-RS endpoint for the given Study
 * Instance UID using Content-Type: application/dicom.
 *
 * @param {string} baseUrl          - Base URL of the STOW-RS server
 * @param {string} studyInstanceUID - Study Instance UID for the URL path
 * @param {string} sopInstanceUID   - SOP Instance UID (used in result reporting)
 * @param {Buffer} buffer           - Raw DICOM P10 bytes
 * @returns {Promise<UploadResult>}
 * @throws {Error} On network failure or non-JSON response body
 */
async function uploadInstance(
    baseUrl,
    studyInstanceUID,
    sopInstanceUID,
    buffer,
) {
    const url = `${baseUrl}/studies/${studyInstanceUID}`;

    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/dicom",
            Accept: "application/dicom+json",
        },
        body: buffer,
    });

    let body;
    try {
        body = await response.json();
    } catch {
        throw new Error(
            `Server returned HTTP ${response.status} with non-JSON body`,
        );
    }

    // (0008,1199) ReferencedSOPSequence — instance was stored successfully
    const succeeded = body?.["00081199"]?.Value ?? [];
    if (succeeded.length > 0) {
        return { success: true, sopInstanceUID, status: response.status };
    }

    // (0008,1198) FailedSOPSequence — server accepted the request but rejected the instance
    const failed = body?.["00081198"]?.Value ?? [];
    const failureReason = failed[0]?.["00081197"]?.Value?.[0];
    return {
        success: false,
        sopInstanceUID,
        status: response.status,
        failureReason,
    };
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
    const { baseUrl, directory, recursive, dryRun } = parseArgs();

    console.log();
    console.log(bold("STOW-RS CLI"));
    console.log(dim("─".repeat(60)));
    console.log(info(`Server    : ${bold(baseUrl)}`));
    console.log(info(`Directory : ${bold(directory)}`));
    console.log(info(`Recursive : ${recursive}`));
    if (dryRun)
        console.log(warn("Dry-run mode — no HTTP requests will be sent"));
    console.log(dim("─".repeat(60)));
    console.log();

    // ── 1. Discover files ──────────────────────────────────────────────────────
    const allFiles = collectFiles(directory, recursive);
    console.log(
        info(`Found ${bold(String(allFiles.length))} file(s) to examine`),
    );
    console.log();

    if (allFiles.length === 0) {
        console.log(warn("No files found. Exiting."));
        process.exit(0);
    }

    // ── 2. Parse each file ────────────────────────────────────────────────────
    /**
     * @typedef {Object} ParsedFile
     * @property {string} filePath
     * @property {Buffer} buffer
     * @property {string} studyInstanceUID
     * @property {string} sopInstanceUID
     */

    /** @type {ParsedFile[]} */
    const parsed = [];
    let parseErrors = 0;

    for (const filePath of allFiles) {
        const relPath = path.relative(process.cwd(), filePath);

        let buffer;
        try {
            buffer = fs.readFileSync(filePath);
        } catch (err) {
            console.log(
                warn(`Skipped (unreadable)  ${dim(relPath)} — ${err.message}`),
            );
            parseErrors++;
            continue;
        }

        let uids;
        try {
            uids = parseDicomUids(buffer);
        } catch (err) {
            console.log(
                warn(`Skipped (not DICOM)   ${dim(relPath)} — ${err.message}`),
            );
            parseErrors++;
            continue;
        }

        const { studyInstanceUID, sopInstanceUID } = uids;
        parsed.push({
            filePath: relPath,
            buffer,
            studyInstanceUID,
            sopInstanceUID,
        });
        console.log(
            ok(
                `Parsed    ${dim(relPath)}  ${c.grey}[${sopInstanceUID}]${c.reset}`,
            ),
        );
    }

    console.log();
    console.log(dim("─".repeat(60)));
    console.log(
        info(
            `${bold(String(parsed.length))} valid DICOM instance(s) ready to upload`,
        ),
    );
    if (parseErrors > 0) {
        console.log(
            warn(`${parseErrors} file(s) skipped due to read/parse errors`),
        );
    }
    console.log(dim("─".repeat(60)));
    console.log();

    if (parsed.length === 0) {
        console.log(warn("No valid DICOM instances to upload. Exiting."));
        process.exit(parseErrors > 0 ? 1 : 0);
    }

    if (dryRun) {
        console.log(warn("Dry-run: skipping upload."));
        console.log();
        for (const { filePath, studyInstanceUID, sopInstanceUID } of parsed) {
            console.log(`  ${c.cyan}${sopInstanceUID}${c.reset}`);
            console.log(
                `    ${dim("study")}  ${c.grey}${studyInstanceUID}${c.reset}`,
            );
            console.log(`    ${dim("file")}   ${c.grey}${filePath}${c.reset}`);
        }
        console.log();
        process.exit(0);
    }

    // ── 3. Upload each instance individually ──────────────────────────────────
    console.log(bold(`Uploading ${parsed.length} instance(s)…`));
    console.log();

    let succeeded = 0;
    let failed = 0;
    let httpErrors = 0;

    for (const {
        filePath,
        buffer,
        studyInstanceUID,
        sopInstanceUID,
    } of parsed) {
        process.stdout.write(`  ${c.cyan}→${c.reset} ${dim(filePath)} … `);

        let result;
        try {
            result = await uploadInstance(
                baseUrl,
                studyInstanceUID,
                sopInstanceUID,
                buffer,
            );
        } catch (err) {
            process.stdout.write(`${c.red}ERROR${c.reset}\n`);
            console.error(`    ${fail(err.message)}`);
            httpErrors++;
            continue;
        }

        if (result.success) {
            process.stdout.write(`${c.green}OK${c.reset}\n`);
            succeeded++;
        } else {
            const reasonHex =
                result.failureReason !== undefined
                    ? ` ${c.grey}reason=0x${result.failureReason.toString(16).toUpperCase().padStart(4, "0")}${c.reset}`
                    : "";
            process.stdout.write(`${c.red}FAILED${c.reset}${reasonHex}\n`);
            failed++;
        }
    }

    // ── 4. Final summary ──────────────────────────────────────────────────────
    console.log();
    console.log(dim("─".repeat(60)));
    console.log(bold("Summary"));
    console.log(dim("─".repeat(60)));
    console.log(
        `  ${c.green}Stored  ${c.reset}: ${bold(String(succeeded))} instance(s)`,
    );
    if (failed > 0) {
        console.log(
            `  ${c.red}Failed  ${c.reset}: ${bold(String(failed))} instance(s)`,
        );
    }
    if (parseErrors > 0) {
        console.log(
            `  ${c.yellow}Skipped ${c.reset}: ${bold(String(parseErrors))} file(s) (not valid DICOM)`,
        );
    }
    if (httpErrors > 0) {
        console.log(
            `  ${c.red}HTTP err${c.reset}: ${bold(String(httpErrors))} request(s) failed`,
        );
    }
    console.log(dim("─".repeat(60)));
    console.log();

    process.exit(failed > 0 || httpErrors > 0 ? 1 : 0);
}

main().catch((err) => {
    console.error(fail(`Unexpected error: ${err.message}`));
    console.error(err.stack);
    process.exit(1);
});
