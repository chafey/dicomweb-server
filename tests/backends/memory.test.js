/**
 * @fileoverview Unit tests for MemoryBackend.
 */

import { MemoryBackend } from '../../src/backends/memory.js';
import { NotFoundError, ConflictError } from '../../src/errors.js';

// ── Fixtures ─────────────────────────────────────────────────────────────────

const STUDY_UID  = '1.2.840.10008.5.1.4.1.1.2.1';
const SERIES_UID = '1.2.840.10008.5.1.4.1.1.2.2';
const SOP_UID    = '1.2.840.10008.5.1.4.1.1.2.3';

const BASE_INSTANCE = {
  studyInstanceUID:  STUDY_UID,
  seriesInstanceUID: SERIES_UID,
  sopInstanceUID:    SOP_UID,
  metadata: {
    patientID:        'P001',
    patientName:      'DOE^JOHN',
    studyDate:        '20230101',
    modality:         'CT',
    studyDescription: 'Chest CT',
    seriesNumber:     1
  },
  buffer: Buffer.from('fake-dicom-bytes')
};

function makeBackend() {
  return new MemoryBackend();
}

async function backendWithOne() {
  const backend = makeBackend();
  await backend.storeInstance({ ...BASE_INSTANCE });
  return backend;
}

// ── storeInstance ─────────────────────────────────────────────────────────────

describe('MemoryBackend.storeInstance', () => {
  test('stores an instance and returns its UIDs', async () => {
    const backend = makeBackend();
    const result = await backend.storeInstance({ ...BASE_INSTANCE });

    expect(result).toEqual({
      studyInstanceUID:  STUDY_UID,
      seriesInstanceUID: SERIES_UID,
      sopInstanceUID:    SOP_UID
    });
  });

  test('stores multiple instances in the same study/series', async () => {
    const backend = makeBackend();
    await backend.storeInstance({ ...BASE_INSTANCE });
    await backend.storeInstance({
      ...BASE_INSTANCE,
      sopInstanceUID: 'sop-2',
      metadata: { ...BASE_INSTANCE.metadata }
    });

    const instances = await backend.findInstances(STUDY_UID, SERIES_UID);
    expect(instances).toHaveLength(2);
  });

  test('stores instances across multiple studies', async () => {
    const backend = makeBackend();
    await backend.storeInstance({ ...BASE_INSTANCE });
    await backend.storeInstance({
      studyInstanceUID:  'study-2',
      seriesInstanceUID: 'series-2',
      sopInstanceUID:    'sop-2',
      metadata: { patientID: 'P002', patientName: 'SMITH^JANE', modality: 'MR' }
    });

    const studies = await backend.findStudies();
    expect(studies).toHaveLength(2);
  });

  test('throws ConflictError when storing a duplicate instance UID', async () => {
    const backend = await backendWithOne();
    await expect(backend.storeInstance({ ...BASE_INSTANCE })).rejects.toThrow(ConflictError);
  });

  test('throws when studyInstanceUID is missing', async () => {
    const backend = makeBackend();
    await expect(
      backend.storeInstance({ seriesInstanceUID: SERIES_UID, sopInstanceUID: SOP_UID })
    ).rejects.toThrow();
  });

  test('throws when seriesInstanceUID is missing', async () => {
    const backend = makeBackend();
    await expect(
      backend.storeInstance({ studyInstanceUID: STUDY_UID, sopInstanceUID: SOP_UID })
    ).rejects.toThrow();
  });

  test('throws when sopInstanceUID is missing', async () => {
    const backend = makeBackend();
    await expect(
      backend.storeInstance({ studyInstanceUID: STUDY_UID, seriesInstanceUID: SERIES_UID })
    ).rejects.toThrow();
  });

  test('accepts null buffer', async () => {
    const backend = makeBackend();
    const result = await backend.storeInstance({ ...BASE_INSTANCE, buffer: null });
    expect(result.sopInstanceUID).toBe(SOP_UID);
  });

  test('accepts empty metadata', async () => {
    const backend = makeBackend();
    const result = await backend.storeInstance({
      studyInstanceUID:  STUDY_UID,
      seriesInstanceUID: SERIES_UID,
      sopInstanceUID:    SOP_UID,
      metadata: {}
    });
    expect(result.sopInstanceUID).toBe(SOP_UID);
  });
});

// ── findStudies ───────────────────────────────────────────────────────────────

describe('MemoryBackend.findStudies', () => {
  test('returns all studies when no query params given', async () => {
    const backend = await backendWithOne();
    const results = await backend.findStudies();
    expect(results).toHaveLength(1);
    expect(results[0].studyInstanceUID).toBe(STUDY_UID);
  });

  test('returns empty array when no studies exist', async () => {
    const backend = makeBackend();
    const results = await backend.findStudies();
    expect(results).toEqual([]);
  });

  test('filters by patientID (exact match)', async () => {
    const backend = await backendWithOne();
    const match   = await backend.findStudies({ patientID: 'P001' });
    const noMatch = await backend.findStudies({ patientID: 'P999' });
    expect(match).toHaveLength(1);
    expect(noMatch).toHaveLength(0);
  });

  test('filters by patientName (exact match, case-insensitive)', async () => {
    const backend = await backendWithOne();
    const results = await backend.findStudies({ patientName: 'doe^john' });
    expect(results).toHaveLength(1);
  });

  test('supports fuzzy matching on patientName', async () => {
    const backend = await backendWithOne();
    const results = await backend.findStudies({ patientName: 'doe', fuzzymatching: 'true' });
    expect(results).toHaveLength(1);
  });

  test('fuzzy matching returns no results when substring absent', async () => {
    const backend = await backendWithOne();
    const results = await backend.findStudies({ patientName: 'xyz', fuzzymatching: 'true' });
    expect(results).toHaveLength(0);
  });

  test('applies limit pagination', async () => {
    const backend = makeBackend();
    for (let i = 0; i < 5; i++) {
      await backend.storeInstance({
        studyInstanceUID: `study-${i}`,
        seriesInstanceUID: `series-${i}`,
        sopInstanceUID: `sop-${i}`,
        metadata: {}
      });
    }
    const results = await backend.findStudies({ limit: 2 });
    expect(results).toHaveLength(2);
  });

  test('applies offset pagination', async () => {
    const backend = makeBackend();
    for (let i = 0; i < 5; i++) {
      await backend.storeInstance({
        studyInstanceUID: `study-${i}`,
        seriesInstanceUID: `series-${i}`,
        sopInstanceUID: `sop-${i}`,
        metadata: {}
      });
    }
    const results = await backend.findStudies({ offset: 3 });
    expect(results).toHaveLength(2);
  });

  test('applies limit and offset together', async () => {
    const backend = makeBackend();
    for (let i = 0; i < 5; i++) {
      await backend.storeInstance({
        studyInstanceUID: `study-${i}`,
        seriesInstanceUID: `series-${i}`,
        sopInstanceUID: `sop-${i}`,
        metadata: {}
      });
    }
    const results = await backend.findStudies({ limit: 2, offset: 2 });
    expect(results).toHaveLength(2);
  });
});

// ── findSeries ────────────────────────────────────────────────────────────────

describe('MemoryBackend.findSeries', () => {
  test('returns all series in a study', async () => {
    const backend = await backendWithOne();
    const results = await backend.findSeries(STUDY_UID);
    expect(results).toHaveLength(1);
    expect(results[0].seriesInstanceUID).toBe(SERIES_UID);
  });

  test('filters by modality', async () => {
    const backend = await backendWithOne();
    const match   = await backend.findSeries(STUDY_UID, { modality: 'CT' });
    const noMatch = await backend.findSeries(STUDY_UID, { modality: 'MR' });
    expect(match).toHaveLength(1);
    expect(noMatch).toHaveLength(0);
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.findSeries('unknown-study')).rejects.toThrow(NotFoundError);
  });

  test('applies limit and offset', async () => {
    const backend = makeBackend();
    for (let i = 0; i < 4; i++) {
      await backend.storeInstance({
        studyInstanceUID:  STUDY_UID,
        seriesInstanceUID: `series-${i}`,
        sopInstanceUID:    `sop-${i}`,
        metadata: { modality: 'CT' }
      });
    }
    const results = await backend.findSeries(STUDY_UID, { limit: 2, offset: 1 });
    expect(results).toHaveLength(2);
  });
});

// ── findInstances ─────────────────────────────────────────────────────────────

describe('MemoryBackend.findInstances', () => {
  test('returns all instances in a series', async () => {
    const backend = await backendWithOne();
    const results = await backend.findInstances(STUDY_UID, SERIES_UID);
    expect(results).toHaveLength(1);
    expect(results[0].sopInstanceUID).toBe(SOP_UID);
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.findInstances('unknown-study', SERIES_UID)).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown series', async () => {
    const backend = await backendWithOne();
    await expect(backend.findInstances(STUDY_UID, 'unknown-series')).rejects.toThrow(NotFoundError);
  });
});

// ── getStudy ──────────────────────────────────────────────────────────────────

describe('MemoryBackend.getStudy', () => {
  test('returns all instance records for a study', async () => {
    const backend = await backendWithOne();
    const records = await backend.getStudy(STUDY_UID);
    expect(records).toHaveLength(1);
    expect(records[0]).toHaveProperty('metadata');
    expect(records[0]).toHaveProperty('buffer');
  });

  test('returns records from all series in the study', async () => {
    const backend = makeBackend();
    await backend.storeInstance({ ...BASE_INSTANCE });
    await backend.storeInstance({
      studyInstanceUID:  STUDY_UID,
      seriesInstanceUID: 'series-2',
      sopInstanceUID:    'sop-2',
      metadata: {}
    });
    const records = await backend.getStudy(STUDY_UID);
    expect(records).toHaveLength(2);
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.getStudy('unknown')).rejects.toThrow(NotFoundError);
  });

  test('returned records are copies (mutations do not affect stored data)', async () => {
    const backend = await backendWithOne();
    const [record] = await backend.getStudy(STUDY_UID);
    record.metadata.patientID = 'MUTATED';

    const [fresh] = await backend.getStudy(STUDY_UID);
    expect(fresh.metadata.patientID).toBe('P001');
  });
});

// ── getSeries ─────────────────────────────────────────────────────────────────

describe('MemoryBackend.getSeries', () => {
  test('returns all instance records in a series', async () => {
    const backend = await backendWithOne();
    const records = await backend.getSeries(STUDY_UID, SERIES_UID);
    expect(records).toHaveLength(1);
    expect(records[0].buffer).toEqual(BASE_INSTANCE.buffer);
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.getSeries('unknown', SERIES_UID)).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown series', async () => {
    const backend = await backendWithOne();
    await expect(backend.getSeries(STUDY_UID, 'unknown')).rejects.toThrow(NotFoundError);
  });
});

// ── getInstance ───────────────────────────────────────────────────────────────

describe('MemoryBackend.getInstance', () => {
  test('returns the instance record', async () => {
    const backend = await backendWithOne();
    const record = await backend.getInstance(STUDY_UID, SERIES_UID, SOP_UID);
    expect(record.metadata.patientID).toBe('P001');
    expect(record.buffer).toEqual(BASE_INSTANCE.buffer);
  });

  test('throws NotFoundError for unknown instance', async () => {
    const backend = await backendWithOne();
    await expect(backend.getInstance(STUDY_UID, SERIES_UID, 'unknown-sop')).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown series', async () => {
    const backend = await backendWithOne();
    await expect(backend.getInstance(STUDY_UID, 'unknown-series', SOP_UID)).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.getInstance('unknown', SERIES_UID, SOP_UID)).rejects.toThrow(NotFoundError);
  });
});

// ── getFrames ─────────────────────────────────────────────────────────────────

describe('MemoryBackend.getFrames', () => {
  test('returns an array with one entry per requested frame', async () => {
    const backend = await backendWithOne();
    const frames = await backend.getFrames(STUDY_UID, SERIES_UID, SOP_UID, [1, 2, 3]);
    expect(frames).toHaveLength(3);
  });

  test('each frame entry is a Buffer', async () => {
    const backend = await backendWithOne();
    const frames = await backend.getFrames(STUDY_UID, SERIES_UID, SOP_UID, [1]);
    expect(Buffer.isBuffer(frames[0])).toBe(true);
  });

  test('throws NotFoundError for unknown instance', async () => {
    const backend = await backendWithOne();
    await expect(backend.getFrames(STUDY_UID, SERIES_UID, 'unknown', [1])).rejects.toThrow(NotFoundError);
  });
});

// ── getMetadata ───────────────────────────────────────────────────────────────

describe('MemoryBackend.getMetadata', () => {
  test('returns array of metadata for all instances in a study', async () => {
    const backend = await backendWithOne();
    const result = await backend.getMetadata(STUDY_UID);
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
    expect(result[0].sopInstanceUID).toBe(SOP_UID);
  });

  test('returns array of metadata for all instances in a series', async () => {
    const backend = await backendWithOne();
    const result = await backend.getMetadata(STUDY_UID, SERIES_UID);
    expect(Array.isArray(result)).toBe(true);
    expect(result[0].seriesInstanceUID).toBe(SERIES_UID);
  });

  test('returns single metadata object for a specific instance', async () => {
    const backend = await backendWithOne();
    const result = await backend.getMetadata(STUDY_UID, SERIES_UID, SOP_UID);
    expect(Array.isArray(result)).toBe(false);
    expect(result.sopInstanceUID).toBe(SOP_UID);
    expect(result.patientID).toBe('P001');
  });

  test('throws NotFoundError for unknown study', async () => {
    const backend = makeBackend();
    await expect(backend.getMetadata('unknown')).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown series', async () => {
    const backend = await backendWithOne();
    await expect(backend.getMetadata(STUDY_UID, 'unknown-series')).rejects.toThrow(NotFoundError);
  });

  test('throws NotFoundError for unknown instance', async () => {
    const backend = await backendWithOne();
    await expect(backend.getMetadata(STUDY_UID, SERIES_UID, 'unknown-sop')).rejects.toThrow(NotFoundError);
  });
});

// ── deleteInstance ────────────────────────────────────────────────────────────

describe('MemoryBackend.deleteInstance', () => {
  test('returns true when instance is successfully deleted', async () => {
    const backend = await backendWithOne();
    const result = await backend.deleteInstance(STUDY_UID, SERIES_UID, SOP_UID);
    expect(result).toBe(true);
  });

  test('instance is no longer retrievable after deletion', async () => {
    const backend = await backendWithOne();
    await backend.deleteInstance(STUDY_UID, SERIES_UID, SOP_UID);
    await expect(backend.getInstance(STUDY_UID, SERIES_UID, SOP_UID)).rejects.toThrow(NotFoundError);
  });

  test('returns false when instance does not exist', async () => {
    const backend = makeBackend();
    const result = await backend.deleteInstance(STUDY_UID, SERIES_UID, 'nonexistent');
    expect(result).toBe(false);
  });

  test('returns false when study does not exist', async () => {
    const backend = makeBackend();
    const result = await backend.deleteInstance('unknown', SERIES_UID, SOP_UID);
    expect(result).toBe(false);
  });

  test('returns false when series does not exist', async () => {
    const backend = await backendWithOne();
    const result = await backend.deleteInstance(STUDY_UID, 'unknown-series', SOP_UID);
    expect(result).toBe(false);
  });

  test('cascades deletion — removes empty series after last instance deleted', async () => {
    const backend = await backendWithOne();
    await backend.deleteInstance(STUDY_UID, SERIES_UID, SOP_UID);
    await expect(backend.findSeries(STUDY_UID)).rejects.toThrow(NotFoundError);
  });

  test('cascades deletion — removes empty study after last series deleted', async () => {
    const backend = await backendWithOne();
    await backend.deleteInstance(STUDY_UID, SERIES_UID, SOP_UID);
    const studies = await backend.findStudies();
    expect(studies).toHaveLength(0);
  });

  test('does not cascade when series still has other instances', async () => {
    const backend = await backendWithOne();
    await backend.storeInstance({
      ...BASE_INSTANCE,
      sopInstanceUID: 'sop-2'
    });
    await backend.deleteInstance(STUDY_UID, SERIES_UID, SOP_UID);

    const instances = await backend.findInstances(STUDY_UID, SERIES_UID);
    expect(instances).toHaveLength(1);
    expect(instances[0].sopInstanceUID).toBe('sop-2');
  });
});
