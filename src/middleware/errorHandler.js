/**
 * @fileoverview Centralized Express error handling middleware.
 */

import { DicomWebError } from '../errors.js';

/**
 * Express error handling middleware. Maps DicomWebError subclasses to
 * appropriate HTTP status codes and returns a consistent JSON error body.
 *
 * Must be registered as the last middleware in the Express app with four
 * parameters so Express recognises it as an error handler.
 *
 * @param {Error} err - The error object
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err instanceof DicomWebError ? err.statusCode : 500;
  const name = err.name || 'InternalServerError';
  const message = err.message || 'An unexpected error occurred';

  console.error(`[${new Date().toISOString()}] ${name} (${statusCode}): ${message}`);

  res.status(statusCode).json({
    error: name,
    message,
    status: statusCode
  });
}
