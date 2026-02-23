/**
 * @fileoverview Utility for scanning the DICOM storage directory and
 * discovering stored studies.
 *
 * The on-disk layout written by storeDicomFile is:
 *   {dicomRootFolder}/{studyInstanceUID}/{seriesInstanceUID}/{sopInstanceUID}
 *
 * scanStudies() descends two directory levels to locate the first available
 * DICOM file for each study. Only one file per study is needed for QIDO-RS
 * because study-level attributes are identical across every instance in a
 * study.
 */

import fs from 'fs';
import path from 'path';

/**
 * @typedef {Object} StudyScanEntry
 * @property {string} studyInstanceUID - Study Instance UID (the study dir name)
 * @property {string} filePath         - Absolute path to one DICOM P10 file
 *                                       within the study
 */

/**
 * Scans `rootFolder` for stored studies and returns one representative DICOM
 * file path per study.
 *
 * Layout assumed:
 *   rootFolder/
 *     {studyInstanceUID}/        ← level 1: study directories
 *       {seriesInstanceUID}/     ← level 2: series directories
 *         {sopInstanceUID}       ← level 3: DICOM P10 files
 *
 * Entries at any level that cannot be read, are not directories (at levels 1–2),
 * or are empty are silently skipped so that a single corrupt entry never blocks
 * the whole scan.
 *
 * @param {string} rootFolder - Absolute path to the DICOM root storage folder
 * @returns {Promise<StudyScanEntry[]>} One entry per study that has at least
 *   one readable DICOM file on disk. Returns an empty array if rootFolder does
 *   not exist or contains no studies.
 *
 * @example
 * import { scanStudies } from './lib/scanStudies.js';
 * import { dicomRootFolder } from './config.js';
 *
 * const studies = await scanStudies(dicomRootFolder);
 * for (const { studyInstanceUID, filePath } of studies) {
 *   console.log(studyInstanceUID, filePath);
 * }
 */
export async function scanStudies(rootFolder) {
    // If the root folder doesn't exist yet there are simply no studies.
    try {
        await fs.promises.access(rootFolder);
    } catch {
        return [];
    }

    let studyEntries;
    try {
        studyEntries = await fs.promises.readdir(rootFolder, {
            withFileTypes: true,
        });
    } catch (err) {
        console.error(`[scanStudies] Cannot read root folder ${rootFolder}: ${err.message}`);
        return [];
    }

    const results = [];

    for (const studyEntry of studyEntries) {
        if (!studyEntry.isDirectory()) continue;

        const studyInstanceUID = studyEntry.name;
        const studyDir = path.join(rootFolder, studyInstanceUID);

        const filePath = await findFirstFile(studyDir);
        if (filePath !== null) {
            results.push({ studyInstanceUID, filePath });
        }
    }

    return results;
}

/**
 * Returns the absolute path of the first regular file found by descending into
 * `dir` → any subdirectory → any file. Returns `null` if none is found.
 *
 * @param {string} dir - Absolute path of a study directory
 * @returns {Promise<string|null>}
 */
async function findFirstFile(dir) {
    let seriesEntries;
    try {
        seriesEntries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
        console.error(`[scanStudies] Cannot read study dir ${dir}: ${err.message}`);
        return null;
    }

    // Sort for deterministic selection across runs.
    seriesEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const seriesEntry of seriesEntries) {
        if (!seriesEntry.isDirectory()) continue;

        const seriesDir = path.join(dir, seriesEntry.name);

        let instanceEntries;
        try {
            instanceEntries = await fs.promises.readdir(seriesDir, {
                withFileTypes: true,
            });
        } catch (err) {
            console.error(
                `[scanStudies] Cannot read series dir ${seriesDir}: ${err.message}`,
            );
            continue;
        }

        instanceEntries.sort((a, b) => a.name.localeCompare(b.name));

        for (const instanceEntry of instanceEntries) {
            if (!instanceEntry.isFile()) continue;
            return path.join(seriesDir, instanceEntry.name);
        }
    }

    return null;
}
