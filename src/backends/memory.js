/**
 * @fileoverview In-memory DICOMweb storage backend.
 */

import { DicomStorage } from './storage.js';
import { NotFoundError, ConflictError } from '../errors.js';

/**
 * In-memory DICOMweb storage backend.
 *
 * Stores all DICOM instances and metadata in memory using nested Maps.
 * Suitable for development, testing, and demonstrations.
 * All data is lost when the process exits.
 *
 * Internal structure:
 * ```
 * _studies: Map<studyInstanceUID, {
 *   metadata: Object,
 *   series: Map<seriesInstanceUID, {
 *     metadata: Object,
 *     instances: Map<sopInstanceUID, {
 *       metadata: Object,
 *       buffer: Buffer|null
 *     }>
 *   }>
 * }>
 * ```
 *
 * @extends DicomStorage
 *
 * @example
 * const backend = new MemoryBackend();
 * await backend.storeInstance({
 *   studyInstanceUID: '1.2.3',
 *   seriesInstanceUID: '1.2.3.1',
 *   sopInstanceUID: '1.2.3.1.1',
 *   metadata: { patientName: 'DOE^JOHN', modality: 'CT' },
 *   buffer: null
 * });
 * const studies = await backend.findStudies({ patientName: 'DOE^JOHN' });
 */
export class MemoryBackend extends DicomStorage {
  constructor() {
    super();
    /** @type {Map<string, Object>} */
    this._studies = new Map();
  }

  /**
   * @inheritdoc
   */
  async storeInstance({
    studyInstanceUID,
    seriesInstanceUID,
    sopInstanceUID,
    metadata = {},
    buffer = null
  }) {
    if (!studyInstanceUID || !seriesInstanceUID || !sopInstanceUID) {
      throw new Error(
        'studyInstanceUID, seriesInstanceUID, and sopInstanceUID are all required'
      );
    }

    // Initialize study record if it does not yet exist
    if (!this._studies.has(studyInstanceUID)) {
      this._studies.set(studyInstanceUID, {
        metadata: {
          studyInstanceUID,
          ...this._pickStudyAttributes(metadata)
        },
        series: new Map()
      });
    }

    const study = this._studies.get(studyInstanceUID);

    // Initialize series record if it does not yet exist
    if (!study.series.has(seriesInstanceUID)) {
      study.series.set(seriesInstanceUID, {
        metadata: {
          studyInstanceUID,
          seriesInstanceUID,
          ...this._pickSeriesAttributes(metadata)
        },
        instances: new Map()
      });
    }

    const series = study.series.get(seriesInstanceUID);

    if (series.instances.has(sopInstanceUID)) {
      throw new ConflictError(
        `Instance ${sopInstanceUID} already exists in series ${seriesInstanceUID}`
      );
    }

    series.instances.set(sopInstanceUID, {
      metadata: { studyInstanceUID, seriesInstanceUID, sopInstanceUID, ...metadata },
      buffer
    });

    return { studyInstanceUID, seriesInstanceUID, sopInstanceUID };
  }

  /**
   * @inheritdoc
   */
  async findStudies(queryParams = {}) {
    const results = [];
    for (const [, study] of this._studies) {
      if (this._matchesQuery(study.metadata, queryParams)) {
        results.push({ ...study.metadata });
      }
    }
    return this._paginate(results, queryParams);
  }

  /**
   * @inheritdoc
   */
  async findSeries(studyInstanceUID, queryParams = {}) {
    const study = this._requireStudy(studyInstanceUID);
    const results = [];
    for (const [, series] of study.series) {
      if (this._matchesQuery(series.metadata, queryParams)) {
        results.push({ ...series.metadata });
      }
    }
    return this._paginate(results, queryParams);
  }

  /**
   * @inheritdoc
   */
  async findInstances(studyInstanceUID, seriesInstanceUID, queryParams = {}) {
    const series = this._requireSeries(studyInstanceUID, seriesInstanceUID);
    const results = [];
    for (const [, instance] of series.instances) {
      if (this._matchesQuery(instance.metadata, queryParams)) {
        results.push({ ...instance.metadata });
      }
    }
    return this._paginate(results, queryParams);
  }

  /**
   * @inheritdoc
   */
  async getStudy(studyInstanceUID) {
    const study = this._requireStudy(studyInstanceUID);
    const results = [];
    for (const [, series] of study.series) {
      for (const [, instance] of series.instances) {
        results.push({ metadata: { ...instance.metadata }, buffer: instance.buffer });
      }
    }
    return results;
  }

  /**
   * @inheritdoc
   */
  async getSeries(studyInstanceUID, seriesInstanceUID) {
    const series = this._requireSeries(studyInstanceUID, seriesInstanceUID);
    const results = [];
    for (const [, instance] of series.instances) {
      results.push({ metadata: { ...instance.metadata }, buffer: instance.buffer });
    }
    return results;
  }

  /**
   * @inheritdoc
   */
  async getInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID) {
    const record = this._requireInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID);
    return { metadata: { ...record.metadata }, buffer: record.buffer };
  }

  /**
   * @inheritdoc
   * Note: without a DICOM parser the full instance buffer is returned for every
   * requested frame. A real implementation would extract individual frames from
   * the pixel data segment.
   */
  async getFrames(studyInstanceUID, seriesInstanceUID, sopInstanceUID, frameNumbers) {
    const record = this._requireInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID);
    // Return the whole buffer once per requested frame number as a placeholder
    return frameNumbers.map(() => record.buffer);
  }

  /**
   * @inheritdoc
   */
  async getMetadata(studyInstanceUID, seriesInstanceUID = null, sopInstanceUID = null) {
    const study = this._requireStudy(studyInstanceUID);

    if (!seriesInstanceUID) {
      // All instance metadata across the entire study
      const results = [];
      for (const [, series] of study.series) {
        for (const [, instance] of series.instances) {
          results.push({ ...instance.metadata });
        }
      }
      return results;
    }

    const series = this._requireSeries(studyInstanceUID, seriesInstanceUID);

    if (!sopInstanceUID) {
      // All instance metadata within the series
      const results = [];
      for (const [, instance] of series.instances) {
        results.push({ ...instance.metadata });
      }
      return results;
    }

    // Single instance metadata
    const instance = series.instances.get(sopInstanceUID);
    if (!instance) {
      throw new NotFoundError(`Instance ${sopInstanceUID} not found`);
    }
    return { ...instance.metadata };
  }

  /**
   * @inheritdoc
   */
  async deleteInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID) {
    const study = this._studies.get(studyInstanceUID);
    if (!study) return false;

    const series = study.series.get(seriesInstanceUID);
    if (!series) return false;

    const deleted = series.instances.delete(sopInstanceUID);

    // Cascade-delete empty parent records
    if (deleted) {
      if (series.instances.size === 0) {
        study.series.delete(seriesInstanceUID);
      }
      if (study.series.size === 0) {
        this._studies.delete(studyInstanceUID);
      }
    }

    return deleted;
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /**
   * Retrieves a study record or throws NotFoundError.
   * @param {string} studyInstanceUID
   * @returns {Object} Internal study record
   */
  _requireStudy(studyInstanceUID) {
    const study = this._studies.get(studyInstanceUID);
    if (!study) throw new NotFoundError(`Study ${studyInstanceUID} not found`);
    return study;
  }

  /**
   * Retrieves a series record or throws NotFoundError.
   * @param {string} studyInstanceUID
   * @param {string} seriesInstanceUID
   * @returns {Object} Internal series record
   */
  _requireSeries(studyInstanceUID, seriesInstanceUID) {
    const study = this._requireStudy(studyInstanceUID);
    const series = study.series.get(seriesInstanceUID);
    if (!series) throw new NotFoundError(`Series ${seriesInstanceUID} not found`);
    return series;
  }

  /**
   * Retrieves an instance record or throws NotFoundError.
   * @param {string} studyInstanceUID
   * @param {string} seriesInstanceUID
   * @param {string} sopInstanceUID
   * @returns {Object} Internal instance record
   */
  _requireInstance(studyInstanceUID, seriesInstanceUID, sopInstanceUID) {
    const series = this._requireSeries(studyInstanceUID, seriesInstanceUID);
    const instance = series.instances.get(sopInstanceUID);
    if (!instance) throw new NotFoundError(`Instance ${sopInstanceUID} not found`);
    return instance;
  }

  /**
   * Returns true when all non-pagination keys in queryParams match the metadata.
   * Supports fuzzy (substring) matching when fuzzymatching=true.
   *
   * @param {Object} metadata - Instance/series/study metadata object
   * @param {Object} queryParams - QIDO query parameters
   * @returns {boolean}
   */
  _matchesQuery(metadata, queryParams) {
    const { limit, offset, includefield, fuzzymatching, ...filters } = queryParams;
    const fuzzy = fuzzymatching === 'true';

    for (const [key, value] of Object.entries(filters)) {
      const metaValue = metadata[key];
      if (metaValue === undefined || metaValue === null) {
        // A missing attribute does not satisfy the filter
        return false;
      }
      const meta = String(metaValue).toLowerCase();
      const query = String(value).toLowerCase();

      if (fuzzy) {
        if (!meta.includes(query)) return false;
      } else {
        if (meta !== query) return false;
      }
    }
    return true;
  }

  /**
   * Applies limit/offset pagination to a results array.
   *
   * @param {Object[]} results - Full result set
   * @param {Object} queryParams
   * @param {number} [queryParams.offset=0]
   * @param {number} [queryParams.limit]
   * @returns {Object[]} Paginated slice
   */
  _paginate(results, { offset = 0, limit } = {}) {
    const start = Number(offset);
    const end = limit !== undefined ? start + Number(limit) : undefined;
    return results.slice(start, end);
  }

  /**
   * Picks study-level attributes from a full metadata object.
   * @param {Object} metadata
   * @returns {Object}
   */
  _pickStudyAttributes(metadata) {
    const {
      patientID,
      patientName,
      patientBirthDate,
      patientSex,
      studyDate,
      studyTime,
      studyDescription,
      accessionNumber
    } = metadata;
    return {
      patientID,
      patientName,
      patientBirthDate,
      patientSex,
      studyDate,
      studyTime,
      studyDescription,
      accessionNumber
    };
  }

  /**
   * Picks series-level attributes from a full metadata object.
   * @param {Object} metadata
   * @returns {Object}
   */
  _pickSeriesAttributes(metadata) {
    const { modality, seriesNumber, seriesDescription, bodyPartExamined } = metadata;
    return { modality, seriesNumber, seriesDescription, bodyPartExamined };
  }
}
