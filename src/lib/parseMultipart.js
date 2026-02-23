/**
 * @fileoverview Multipart/related body parser utility.
 * Wraps busboy to collect all DICOM parts from a multipart/related request
 * into an array of Buffers, one per part.
 */

import busboy from 'busboy';

/**
 * Parses a multipart/related request body and returns each part's raw bytes
 * as a Buffer.
 *
 * busboy was designed for multipart/form-data but the boundary parsing logic
 * is identical for multipart/related. We override the content-type subtype
 * before passing headers to busboy so it does not reject the request.
 *
 * @param {import('express').Request} req - Incoming Express request
 * @returns {Promise<Buffer[]>} Resolves with one Buffer per multipart part
 * @throws {Error} If busboy emits an error during parsing
 *
 * @example
 * const parts = await parseMultipartRelated(req);
 * for (const buffer of parts) {
 *   // each buffer contains raw DICOM P10 bytes for one instance
 * }
 */
export async function parseMultipartRelated(req) {
  return new Promise((resolve, reject) => {
    // busboy rejects multipart/related — swap the subtype to multipart/form-data
    // while preserving the boundary parameter so parsing works correctly.
    const contentType = (req.headers['content-type'] || '').replace(
      'multipart/related',
      'multipart/form-data'
    );

    const bb = busboy({
      headers: {
        ...req.headers,
        'content-type': contentType
      }
    });

    const parts = [];

    bb.on('file', (_fieldname, fileStream, _info) => {
      const chunks = [];

      fileStream.on('data', (chunk) => {
        chunks.push(chunk);
      });

      fileStream.on('end', () => {
        parts.push(Buffer.concat(chunks));
      });

      fileStream.on('error', (err) => {
        reject(err);
      });
    });

    bb.on('close', () => {
      resolve(parts);
    });

    bb.on('error', (err) => {
      reject(err);
    });

    req.pipe(bb);
  });
}
