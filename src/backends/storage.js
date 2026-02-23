/**
 * @fileoverview Abstract storage interface for DICOMweb backends.
 * All concrete backends must extend DicomStorage and implement every method.
 */

/**
 * @typedef {Object} InstanceRecord
 * @property {Object} metadata - DICOM metadata attributes as a plain object
 * @property {Buffer|null} buffer - Raw DICOM bytes, or null if not stored
 */

/**
 * @typedef {Object} StoreResult
 * @property {string} studyInstanceUID - Study Instance UID of stored instance
 * @property {string} seriesInstanceUID - Series Instance UID of stored instance
 * @property {string} sopInstanceUID - SOP Instance UID of stored instance
 */

/**
 * Abstract base class defining the storage contract for a DICOMweb backend.
 * Concrete implementations (e.g. MemoryBackend, FilesystemBackend) must
 * extend this class and implement all methods.
 *
 * @example
 * class MyBackend extends DicomStorage {
 *   async storeInstance({ studyInstanceUID, seriesInstanceUID, sopInstanceUID, metadata, buffer }) {
 *     // ... persist to your storage layer
 *     return { studyInstanceUID, seriesInstanceUID, sopInstanceUID };
 *   }
 *   // ... implement remaining methods
 * }
 */
export class DicomStorage {
  /**
   * Store a DICOM instance in the backend.
   *
   * @param {Object} params
   * @param {string} params.studyInstanceUID - Study Instance UID
   * @param {string} params.seriesInstanceUID - Series Instance UID
   * @param {string} params.sopInstanceUID - SOP Instance UID
   * @param {Object} [params.metadata={}] - DICOM metadata attributes
   * @param {Buffer|null} [params.buffer=null] - Raw DICOM bytes
   * @returns {Promise<StoreResult>}
   * @throws {ConflictError} If an instance with the same UIDs already exists
   */
  async storeInstance({ studyInstanceUID, seriesInstanceUID, sopInstanceUID, metadata, buffer }) {
    throw new Error('storeInstance() must be implemented by subclass');
  }

  /**
   * Search for studies matching the given QIDO query parameters.
   * Supports standard QIDO attributes (patientID, patientName, studyDate, etc.)
   * as well as pagination via `limit` and `offset`.
   *
   * @param {Object} [queryParams={}] - QIDO-RS query parameters
   * @param {string} [queryParams.patientID]
   * @param {string} [queryParams.patientName]
   * @param {string} [queryParams.studyDate]
   * @param {string} [queryParams.accessionNumber]
   * @param {string} [queryParams.studyInstanceUID]
   * @param {number} [queryParams.limit] - Maximum number of results to return
   * @param {number} [queryParams.offset=0] - Number of results to skip
   * @param {string} [queryParams.fuzzymatching] - 'true' to enable fuzzy name matching
   * @returns {Promise<Object[]>} Array of study metadata objects
   */
  async findStudies(queryParams = {}) {
    throw new Error('findStudies() must be implemented by subclass');
  }

  /**
   * Search for series within a study matching the given QIDO query parameters.
   *
   * @param {string} studyInstanceUID - Study Instance UID to scope the search
   * @param {Object} [queryParams={}] - QIDO-RS query parameters
   * @param {string} [queryParams.modality]
   * @param {string} [queryParams.seriesInstanceUID]
   * @param {number} [queryParams.limit]
   * @param {number} [queryParams.offset=0]
   * @param {string} [queryParams.fuzzymatching]
   * @returns {Promise<Object[]>} Array of series metadata objects
   * @throws {NotFoundError} If the study does not exist
   */
  async findSeries(studyInstanceUID, queryParams = {}) {
    throw new Error('findSeries() must be implemented by subclass');
  }

  /**
   * Search for instances within a series matching the given QIDO query parameters.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string} seriesInstanceUID - Series Instance UID
   * @param {Object} [queryParams={}] - QIDO-RS query parameters
   * @param {string} [queryParams.sopInstanceUID]
   * @param {number} [queryParams.limit]
   * @param {number} [queryParams.offset=0]
   * @param {string} [queryParams.fuzzymatching]
   * @returns {Promise<Object[]>} Array of instance metadata objects
   * @throws {NotFoundError} If the study or series does not exist
   */
  async findInstances(studyInstanceUID, seriesInstanceUID, queryParams = {}) {
    throw new Error('findInstances() must be implemented by subclass');
  }

  /**
   * Retrieve all instances belonging to a study.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @returns {Promise<InstanceRecord[]>} Array of instance records
   * @throws {NotFoundError} If the study does not exist
   */
  async getStudy(studyInstanceUID) {
    throw new Error('getStudy() must be implemented by subclass');
  }

  /**
   * Retrieve all instances belonging to a series.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string} seriesInstanceUID - Series Instance UID
   * @returns {Promise<InstanceRecord[]>} Array of instance records
   * @throws {NotFoundError} If the study or series does not exist
   */
  async getSeries(studyInstanceUID, seriesInstanceUID) {
    throw new Error('getSeries() must be implemented by subclass');
  }

  /**
   * Retrieve a single DICOM instance by its UIDs.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string} seriesInstanceUID - Series Instance UID
   * @param {string} sopInstanceUID - SOP Instance UID
   * @returns {Promise<InstanceRecord>} The instance record
   * @throws {NotFoundError} If the instance does not exist
   */
  async getInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID) {
    throw new Error('getInstance() must be implemented by subclass');
  }

  /**
   * Retrieve specific frames from a DICOM instance.
   * Frame numbers are 1-based per the DICOM standard.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string} seriesInstanceUID - Series Instance UID
   * @param {string} sopInstanceUID - SOP Instance UID
   * @param {number[]} frameNumbers - 1-based frame numbers to retrieve
   * @returns {Promise<Buffer[]>} Array of raw frame buffers, one per requested frame
   * @throws {NotFoundError} If the instance does not exist
   */
  async getFrames(studyInstanceUID, seriesInstanceUID, sopInstanceUID, frameNumbers) {
    throw new Error('getFrames() must be implemented by subclass');
  }

  /**
   * Retrieve metadata for a study, series, or individual instance.
   * The level of detail depends on which UIDs are provided:
   * - studyInstanceUID only → metadata for all instances in the study
   * - + seriesInstanceUID   → metadata for all instances in the series
   * - + sopInstanceUID      → metadata for the single instance
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string|null} [seriesInstanceUID=null] - Series Instance UID (optional)
   * @param {string|null} [sopInstanceUID=null] - SOP Instance UID (optional)
   * @returns {Promise<Object|Object[]>} A single metadata object or an array
   * @throws {NotFoundError} If the requested resource does not exist
   */
  async getMetadata(studyInstanceUID, seriesInstanceUID = null, sopInstanceUID = null) {
    throw new Error('getMetadata() must be implemented by subclass');
  }

  /**
   * Delete a DICOM instance from the backend.
   * Automatically removes empty parent series and studies after deletion.
   *
   * @param {string} studyInstanceUID - Study Instance UID
   * @param {string} seriesInstanceUID - Series Instance UID
   * @param {string} sopInstanceUID - SOP Instance UID
   * @returns {Promise<boolean>} True if the instance was deleted, false if it did not exist
   */
  async deleteInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID) {
    throw new Error('deleteInstance() must be implemented by subclass');
  }
}
