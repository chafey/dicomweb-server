/**
 * @fileoverview DICOMweb server app factory.
 * Creates and configures an Express application with STOW-RS, QIDO-RS, and
 * WADO-RS routers mounted under a configurable URL prefix.
 */

import express from "express";
import { createStowRsRouter } from "./routers/stow-rs.js";
import { createQidoRsRouter } from "./routers/qido-rs.js";
import { createWadoRsRouter } from "./routers/wado-rs.js";
import { createDeidentifyRouter } from "./routers/deidentify-rs.js";
import { errorHandler } from "./middleware/errorHandler.js";

export { dicomRootFolder } from "./config.js";
export { MemoryBackend } from "./backends/memory.js";
export { DicomStorage } from "./backends/storage.js";
export {
    DicomWebError,
    NotFoundError,
    InvalidRequestError,
    UnsupportedMediaTypeError,
    ConflictError,
    NotImplementedError,
} from "./errors.js";
export { deidentify } from "./lib/deidentify.js";
export { createUidRemapper } from "./lib/uidRemapper.js";

/**
 * @typedef {Object} AppOptions
 * @property {string} [stowPrefix='/stow'] - URL prefix under which STOW-RS
 *   routes are mounted (e.g. '/stow')
 * @property {string} [qidoPrefix='/qido'] - URL prefix under which QIDO-RS
 *   routes are mounted (e.g. '/qido')
 * @property {string} [wadoPrefix='/wado'] - URL prefix under which WADO-RS
 *   routes are mounted (e.g. '/wado')
 */

/**
 * Creates and returns a configured Express application implementing the three
 * core DICOMweb services: STOW-RS, QIDO-RS, and WADO-RS.
 *
 * The storage backend is injected at creation time, making it straightforward
 * to swap implementations (e.g. MemoryBackend for tests, a database-backed
 * backend for production).
 *
 * Each service is mounted under its own URL prefix:
 *   - STOW-RS: stowPrefix (default: '/stow')
 *   - QIDO-RS: qidoPrefix (default: '/qido')
 *   - WADO-RS: wadoPrefix (default: '/wado')
 *
 * @param {import('./backends/storage.js').DicomStorage} storageBackend
 *   The storage backend used by all three service routers.
 * @param {AppOptions} [options={}] - Optional configuration
 * @returns {import('express').Application} Configured Express app
 *
 * @example
 * import { createApp, MemoryBackend } from './src/index.js';
 *
 * const app = createApp(new MemoryBackend());
 * app.listen(3000, () => console.log('DICOMweb server listening on port 3000'));
 */
export function createApp(storageBackend, options = {}) {
    if (!storageBackend) {
        throw new Error("A storage backend must be provided to createApp()");
    }

    const {
        stowPrefix = "/stow",
        qidoPrefix = "/qido",
        wadoPrefix = "/wado",
        deidentifyPrefix = "/deidentify",
    } = options;

    const app = express();

    // ── Request logging ─────────────────────────────────────────────────────────
    app.use((req, _res, next) => {
        console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
        next();
    });

    // ── Health check ────────────────────────────────────────────────────────────
    /**
     * GET /health
     * Simple liveness probe. Returns 200 with server status.
     */
    app.get("/health", (_req, res) => {
        res.json({ status: "ok", service: "dicomweb-server" });
    });

    // ── DICOMweb service routers ─────────────────────────────────────────────────
    // Each service is mounted under its own prefix so that STOW-RS, QIDO-RS,
    // and WADO-RS live at /stow, /qido, and /wado respectively.
    app.use(stowPrefix, createStowRsRouter(storageBackend));
    app.use(qidoPrefix, createQidoRsRouter(storageBackend));
    app.use(wadoPrefix, createWadoRsRouter(storageBackend));
    app.use(deidentifyPrefix, createDeidentifyRouter());

    // ── 404 handler ─────────────────────────────────────────────────────────────
    app.use((_req, res) => {
        res.status(404).json({
            error: "NotFound",
            message: "The requested DICOMweb endpoint does not exist",
            status: 404,
        });
    });

    // ── Centralised error handler ────────────────────────────────────────────────
    // Must be registered last and must have exactly 4 parameters.
    app.use(errorHandler);

    return app;
}
