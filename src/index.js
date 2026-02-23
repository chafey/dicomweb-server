/**
 * @fileoverview DICOMweb server app factory.
 * Creates and configures an Express application with STOW-RS, QIDO-RS, and
 * WADO-RS routers mounted under a configurable URL prefix.
 */

import express from "express";
import { createStowRsRouter } from "./routers/stow-rs.js";
import { createQidoRsRouter } from "./routers/qido-rs.js";
import { createWadoRsRouter } from "./routers/wado-rs.js";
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

/**
 * @typedef {Object} AppOptions
 * @property {string} [prefix='/wado'] - URL prefix under which all DICOMweb
 *   routes are mounted (e.g. '/wado', '/dicomweb', '')
 */

/**
 * Creates and returns a configured Express application implementing the three
 * core DICOMweb services: STOW-RS, QIDO-RS, and WADO-RS.
 *
 * The storage backend is injected at creation time, making it straightforward
 * to swap implementations (e.g. MemoryBackend for tests, a database-backed
 * backend for production).
 *
 * @param {import('./backends/storage.js').DicomStorage} storageBackend
 *   The storage backend used by all three service routers.
 * @param {AppOptions} [options={}] - Optional configuration
 * @returns {import('express').Application} Configured Express app
 *
 * @example
 * import { createApp, MemoryBackend } from './src/index.js';
 *
 * const app = createApp(new MemoryBackend(), { prefix: '/wado' });
 * app.listen(3000, () => console.log('DICOMweb server listening on port 3000'));
 */
export function createApp(storageBackend, options = {}) {
    if (!storageBackend) {
        throw new Error("A storage backend must be provided to createApp()");
    }

    const { prefix = "/wado" } = options;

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
    // All three services share the same URL prefix and storage backend.
    // Route ordering matters: more specific paths (WADO-RS metadata, frames,
    // rendered, thumbnail) are defined inside their respective routers before
    // less specific ones to avoid shadowing.
    app.use(prefix, createStowRsRouter(storageBackend));
    app.use(prefix, createQidoRsRouter(storageBackend));
    app.use(prefix, createWadoRsRouter(storageBackend));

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
