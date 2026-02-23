/**
 * @fileoverview Basic usage example for the DICOMweb server.
 *
 * Demonstrates how to:
 *   - Instantiate a MemoryBackend
 *   - Create the Express app via createApp()
 *   - Start the HTTP server
 *   - Pre-populate the backend with sample DICOM metadata
 *   - Print the available DICOMweb endpoints
 *
 * Usage:
 *   node examples/basic-usage.js
 *   PORT=8080 node examples/basic-usage.js
 */

import { createApp, MemoryBackend } from "../src/index.js";

const PORT = process.env.PORT ?? 3000;
const HOST = process.env.HOST ?? "localhost";
const PREFIX = process.env.DICOMWEB_PREFIX ?? "/wado";

// ── 1. Create storage backend ─────────────────────────────────────────────────

const storage = new MemoryBackend();

// ── 2. Pre-populate with sample DICOM metadata ────────────────────────────────
//
// In a real deployment the backend would be populated via STOW-RS POST requests.
// Here we seed it directly so you can immediately exercise the endpoints once
// they are implemented.

const STUDY_UID = "1.2.840.10008.5.1.4.1.1.2.9999.1";
const SERIES_UID = "1.2.840.10008.5.1.4.1.1.2.9999.1.1";
const SOP_UID = "1.2.840.10008.5.1.4.1.1.2.9999.1.1.1";

await storage.storeInstance({
    studyInstanceUID: STUDY_UID,
    seriesInstanceUID: SERIES_UID,
    sopInstanceUID: SOP_UID,
    metadata: {
        patientID: "P001",
        patientName: "DOE^JOHN",
        patientBirthDate: "19800101",
        patientSex: "M",
        studyDate: "20240101",
        studyTime: "120000",
        studyDescription: "Chest CT",
        accessionNumber: "ACC001",
        modality: "CT",
        seriesNumber: 1,
        seriesDescription: "Axial Chest",
        sopClassUID: "1.2.840.10008.5.1.4.1.1.2",
        instanceNumber: 1,
    },
    buffer: Buffer.from("placeholder-dicom-bytes"),
});

console.log("Seeded MemoryBackend with 1 study, 1 series, 1 instance.");

// Verify the seed data is accessible via the backend directly
const studies = await storage.findStudies();
const series = await storage.findSeries(STUDY_UID);
const instances = await storage.findInstances(STUDY_UID, SERIES_UID);
const metadata = await storage.getMetadata(STUDY_UID, SERIES_UID, SOP_UID);

console.log(`  Studies   : ${studies.length}`);
console.log(`  Series    : ${series.length}`);
console.log(`  Instances : ${instances.length}`);
console.log(`  Sample metadata:`);
console.log(`    Patient  : ${metadata.patientName} (${metadata.patientID})`);
console.log(
    `    Study    : ${metadata.studyDescription} on ${metadata.studyDate}`,
);
console.log(`    Modality : ${metadata.modality}`);

// ── 3. Create the Express app ─────────────────────────────────────────────────

const app = createApp(storage, { prefix: PREFIX });

// ── 4. Start the HTTP server ──────────────────────────────────────────────────

const server = app.listen(PORT, HOST, () => {
    const base = `http://${HOST}:${PORT}`;

    console.log("");
    console.log("=========================================================");
    console.log(`  DICOMweb server running at ${base}`);
    console.log("=========================================================");
    console.log("");
    console.log("  Health check:");
    console.log(`    GET  ${base}/health`);
    console.log("");
    console.log("  STOW-RS  (store)");
    console.log(`    POST ${base}${PREFIX}/studies/:studyInstanceUID`);
    console.log("");
    console.log("  QIDO-RS  (query)");
    console.log(`    GET  ${base}${PREFIX}/studies`);
    console.log(`    GET  ${base}${PREFIX}/studies/:studyInstanceUID/series`);
    console.log("");
    console.log("  WADO-RS  (retrieve)");
    console.log(
        `    GET  ${base}${PREFIX}/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID`,
    );
    console.log("");
    console.log("  Note: DICOMweb endpoints are stubbed and return 501.");
    console.log(
        "  The /health endpoint and MemoryBackend are fully functional.",
    );
    console.log("");
    console.log("  Example requests (copy & paste):");
    console.log(`    curl ${base}/health`);
    console.log(
        `    curl -H "Accept: application/dicom+json" "${base}${PREFIX}/studies"`,
    );
    console.log(
        `    curl -H "Accept: application/dicom+json" "${base}${PREFIX}/studies/${STUDY_UID}/series"`,
    );
    console.log(
        `    curl -H "Accept: multipart/related" "${base}${PREFIX}/studies/${STUDY_UID}/series/${SERIES_UID}/instances/${SOP_UID}"`,
    );
    console.log("");
    console.log("  Press Ctrl+C to stop.");
    console.log("=========================================================");
});

// ── 5. Graceful shutdown ──────────────────────────────────────────────────────

function shutdown(signal) {
    console.log(`\n${signal} received — shutting down gracefully`);
    server.close(() => {
        console.log("Server closed.");
        process.exit(0);
    });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
