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
const STOW_PREFIX = process.env.STOW_PREFIX ?? "/stow";
const QIDO_PREFIX = process.env.QIDO_PREFIX ?? "/qido";
const WADO_PREFIX = process.env.WADO_PREFIX ?? "/wado";

const storage = new MemoryBackend();
const app = createApp(storage, {
    stowPrefix: STOW_PREFIX,
    qidoPrefix: QIDO_PREFIX,
    wadoPrefix: WADO_PREFIX,
});

const server = app.listen(PORT, HOST, () => {
    console.log(`DICOMweb server listening at http://${HOST}:${PORT}`);
    console.log(`  DICOM root folder : ${dicomRootFolder}`);
    console.log(
        `  STOW-RS : POST http://${HOST}:${PORT}${STOW_PREFIX}/studies/:studyInstanceUID`,
    );
    console.log(
        `  QIDO-RS : GET  http://${HOST}:${PORT}${QIDO_PREFIX}/studies`,
    );
    console.log(
        `  QIDO-RS : GET  http://${HOST}:${PORT}${QIDO_PREFIX}/studies/:studyInstanceUID/series`,
    );
    console.log(
        `  WADO-RS : GET  http://${HOST}:${PORT}${WADO_PREFIX}/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID`,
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
