/**
 * @fileoverview HTTP server entry point for the DICOMweb server.
 * Instantiates the Express app with a MemoryBackend and starts listening.
 *
 * Usage:
 *   node src/server.js
 *   PORT=8080 node src/server.js
 */

import { createApp, dicomRootFolder } from "./index.js";
import { MemoryBackend } from "./backends/memory.js";

const PORT = process.env.PORT ?? 3000;
const HOST = process.env.HOST ?? "localhost";
const PREFIX = process.env.DICOMWEB_PREFIX ?? "/wado";

const storage = new MemoryBackend();
const app = createApp(storage, { prefix: PREFIX });

const server = app.listen(PORT, HOST, () => {
    console.log(`DICOMweb server listening at http://${HOST}:${PORT}`);
    console.log(`  DICOM root folder : ${dicomRootFolder}`);
    console.log(
        `  STOW-RS : POST http://${HOST}:${PORT}${PREFIX}/studies/:studyInstanceUID`,
    );
    console.log(`  QIDO-RS : GET  http://${HOST}:${PORT}${PREFIX}/studies`);
    console.log(
        `  QIDO-RS : GET  http://${HOST}:${PORT}${PREFIX}/studies/:studyInstanceUID/series`,
    );
    console.log(
        `  WADO-RS : GET  http://${HOST}:${PORT}${PREFIX}/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID`,
    );
});

// Graceful shutdown
process.on("SIGTERM", () => {
    console.log("SIGTERM received — shutting down gracefully");
    server.close(() => {
        console.log("Server closed");
        process.exit(0);
    });
});

process.on("SIGINT", () => {
    console.log("SIGINT received — shutting down gracefully");
    server.close(() => {
        console.log("Server closed");
        process.exit(0);
    });
});

export { server };
