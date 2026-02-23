/**
 * @fileoverview Server-wide configuration constants.
 * Edit this file to change global settings for the DICOMweb server.
 */

/**
 * Root folder on disk where all DICOM files are stored.
 * Used by storage backends and any file I/O operations that need to
 * locate or persist DICOM data.
 *
 * @type {string}
 */
export const dicomRootFolder = '/tmp/dicom';
