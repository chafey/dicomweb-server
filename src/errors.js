/**
 * @fileoverview Custom error classes for DICOMweb server.
 */

/**
 * Base error class for all DICOMweb errors.
 * @extends Error
 */
export class DicomWebError extends Error {
  /**
   * @param {string} message - Error message
   * @param {number} statusCode - HTTP status code
   */
  constructor(message = 'DICOMweb error', statusCode = 500) {
    super(message);
    this.name = 'DicomWebError';
    this.statusCode = statusCode;
  }
}

/**
 * 404 Not Found - study, series, or instance does not exist.
 * @extends DicomWebError
 */
export class NotFoundError extends DicomWebError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Resource not found') {
    super(message, 404);
    this.name = 'NotFoundError';
  }
}

/**
 * 400 Bad Request - malformed query parameters or invalid request body.
 * @extends DicomWebError
 */
export class InvalidRequestError extends DicomWebError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Invalid request') {
    super(message, 400);
    this.name = 'InvalidRequestError';
  }
}

/**
 * 415 Unsupported Media Type - wrong Content-Type or Accept header.
 * @extends DicomWebError
 */
export class UnsupportedMediaTypeError extends DicomWebError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Unsupported media type') {
    super(message, 415);
    this.name = 'UnsupportedMediaTypeError';
  }
}

/**
 * 409 Conflict - duplicate instance on store.
 * @extends DicomWebError
 */
export class ConflictError extends DicomWebError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Resource already exists') {
    super(message, 409);
    this.name = 'ConflictError';
  }
}

/**
 * 501 Not Implemented - endpoint exists but logic is not yet implemented.
 * @extends DicomWebError
 */
export class NotImplementedError extends DicomWebError {
  /**
   * @param {string} [message]
   */
  constructor(message = 'Not implemented') {
    super(message, 501);
    this.name = 'NotImplementedError';
  }
}
