# dicomweb-server

A Node.js Express server implementing a subset of the [DICOMweb](https://www.dicomstandard.org/standards/view/web-services) services defined in DICOM PS3.18:

- **STOW-RS** — Store DICOM instances over HTTP POST
- **QIDO-RS** — Query/search DICOM objects via HTTP GET
- **WADO-RS** — Retrieve DICOM instances via HTTP GET

## Features

- Standards-compliant URL routing for the four core DICOMweb endpoints
- Configurable URL prefix (e.g. `/wado`, `/dicomweb`, or root)
- Pluggable storage backend via dependency injection
- Built-in `MemoryBackend` for development and testing
- Centralized error handling with consistent JSON error responses
- Content negotiation middleware for `Accept` and `Content-Type` headers
- Health check endpoint at `GET /health`
- Graceful shutdown on `SIGTERM` / `SIGINT`
- Full test suite using Jest and supertest

## Installation

```sh
npm install
```

## Quick Start

```js
import { createApp, MemoryBackend } from './src/index.js';

const app = createApp(new MemoryBackend(), { prefix: '/wado' });

app.listen(3000, () => {
  console.log('DICOMweb server listening on http://localhost:3000');
});
```

Start the bundled server directly:

```sh
npm start
# or with a custom port:
PORT=8080 npm start
```

Environment variables:

| Variable           | Default     | Description                          |
|--------------------|-------------|--------------------------------------|
| `PORT`             | `3000`      | TCP port the server listens on       |
| `HOST`             | `localhost` | Hostname / bind address              |
| `DICOMWEB_PREFIX`  | `/wado`     | URL prefix for all DICOMweb routes   |

## Usage Examples

### Create the app with a custom prefix

```js
import { createApp, MemoryBackend } from './src/index.js';

const app = createApp(new MemoryBackend(), { prefix: '/dicomweb' });
app.listen(3000);
```

### Inject a custom storage backend

```js
import { createApp, DicomStorage } from './src/index.js';

class MyDatabaseBackend extends DicomStorage {
  async storeInstance({ studyInstanceUID, seriesInstanceUID, sopInstanceUID, metadata, buffer }) {
    // persist to your database
    return { studyInstanceUID, seriesInstanceUID, sopInstanceUID };
  }
  // ... implement remaining methods
}

const app = createApp(new MyDatabaseBackend(), { prefix: '/wado' });
app.listen(3000);
```

### Store and retrieve data using MemoryBackend directly

```js
import { MemoryBackend } from './src/index.js';

const storage = new MemoryBackend();

// Store an instance
await storage.storeInstance({
  studyInstanceUID:  '1.2.3',
  seriesInstanceUID: '1.2.3.1',
  sopInstanceUID:    '1.2.3.1.1',
  metadata: {
    patientID:   'P001',
    patientName: 'DOE^JOHN',
    studyDate:   '20240101',
    modality:    'CT'
  },
  buffer: Buffer.from(dicomBytes)
});

// Query studies
const studies = await storage.findStudies({ patientID: 'P001' });

// Retrieve a specific instance
const instance = await storage.getInstance('1.2.3', '1.2.3.1', '1.2.3.1.1');
console.log(instance.metadata, instance.buffer);
```

## API Reference

### `createApp(storageBackend, options?)`

Creates and returns a configured Express application.

| Parameter        | Type           | Description                                       |
|------------------|----------------|---------------------------------------------------|
| `storageBackend` | `DicomStorage` | Storage backend instance (required)               |
| `options.prefix` | `string`       | URL prefix for DICOMweb routes (default: `/wado`) |

Returns: `express.Application`

---

### Endpoints

#### STOW-RS

| Method | Path                                 | Description                                |
|--------|--------------------------------------|--------------------------------------------|
| `POST` | `{prefix}/studies/:studyInstanceUID` | Store instances scoped to a specific study |

**Request headers:**
- `Content-Type: multipart/related; type="application/dicom"`

**Response (200 OK):**
- `Content-Type: application/dicom+json`
- Body: DICOM PS3.18 store response listing succeeded and failed instances

> **Note:** Stubbed — returns `501 Not Implemented`. Multipart body parsing and DICOM metadata extraction are not yet implemented.

---

#### QIDO-RS

| Method | Path                                        | Description                  |
|--------|---------------------------------------------|------------------------------|
| `GET`  | `{prefix}/studies`                          | Search for studies            |
| `GET`  | `{prefix}/studies/:studyInstanceUID/series` | Search series within a study  |

**Request headers:**
- `Accept: application/dicom+json`

**Supported query parameters:**

| Parameter          | Applies to | Description                                  |
|--------------------|------------|----------------------------------------------|
| `PatientID`        | studies    | Exact or fuzzy match on patient ID           |
| `PatientName`      | studies    | Exact or fuzzy match on patient name         |
| `StudyDate`        | studies    | Study date (YYYYMMDD)                        |
| `AccessionNumber`  | studies    | Accession number                             |
| `StudyInstanceUID` | studies    | Study Instance UID                           |
| `Modality`         | series     | DICOM modality (CT, MR, etc.)                |
| `SeriesInstanceUID`| series     | Series Instance UID                          |
| `SeriesNumber`     | series     | Series number                                |
| `limit`            | all        | Maximum number of results to return          |
| `offset`           | all        | Number of results to skip (pagination)       |
| `fuzzymatching`    | all        | `true` to enable fuzzy name matching         |
| `includefield`     | all        | Additional attributes to include in response |

**Response (200 OK):**
- `Content-Type: application/dicom+json`
- Body: JSON array of result objects

> **Note:** Stubbed — returns `501 Not Implemented`.

---

#### WADO-RS

| Method | Path                                                                                     | Description                 |
|--------|------------------------------------------------------------------------------------------|-----------------------------|
| `GET`  | `{prefix}/studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID` | Retrieve a single instance  |

**Request headers:**
- `Accept: multipart/related`

**Response (200 OK):**
- `Content-Type: multipart/related; type="application/dicom"`
- Body: Single DICOM instance serialized as a multipart part

> **Note:** Stubbed — returns `501 Not Implemented`. Multipart response serialisation is not yet implemented.

---

### `DicomStorage` (Abstract Interface)

All storage backends must extend `DicomStorage` and implement the following methods:

| Method           | Signature                                                                     | Returns                      |
|------------------|-------------------------------------------------------------------------------|------------------------------|
| `storeInstance`  | `({ studyInstanceUID, seriesInstanceUID, sopInstanceUID, metadata, buffer })` | `Promise<StoreResult>`       |
| `findStudies`    | `(queryParams?)`                                                              | `Promise<Object[]>`          |
| `findSeries`     | `(studyInstanceUID, queryParams?)`                                            | `Promise<Object[]>`          |
| `findInstances`  | `(studyInstanceUID, seriesInstanceUID, queryParams?)`                         | `Promise<Object[]>`          |
| `getStudy`       | `(studyInstanceUID)`                                                          | `Promise<InstanceRecord[]>`  |
| `getSeries`      | `(studyInstanceUID, seriesInstanceUID)`                                       | `Promise<InstanceRecord[]>`  |
| `getInstance`    | `(studyInstanceUID, seriesInstanceUID, sopInstanceUID)`                       | `Promise<InstanceRecord>`    |
| `getFrames`      | `(studyInstanceUID, seriesInstanceUID, sopInstanceUID, frameNumbers)`         | `Promise<Buffer[]>`          |
| `getMetadata`    | `(studyInstanceUID, seriesInstanceUID?, sopInstanceUID?)`                     | `Promise<Object\|Object[]>`  |
| `deleteInstance` | `(studyInstanceUID, seriesInstanceUID, sopInstanceUID)`                       | `Promise<boolean>`           |

---

### `MemoryBackend`

In-memory implementation of `DicomStorage`. All data is stored in nested `Map` objects and is lost when the process exits.

```js
import { MemoryBackend } from './src/index.js';
const storage = new MemoryBackend();
```

Supports all `DicomStorage` methods including query filtering, fuzzy matching, and limit/offset pagination.

---

### Error Classes

All errors extend `DicomWebError` and carry an HTTP `statusCode` property.

| Class                       | Status | Description                                |
|-----------------------------|--------|--------------------------------------------|
| `DicomWebError`             | 500    | Base error class                           |
| `NotFoundError`             | 404    | Study, series, or instance not found       |
| `InvalidRequestError`       | 400    | Malformed query parameters or request body |
| `UnsupportedMediaTypeError` | 415    | Wrong `Content-Type` or `Accept` header    |
| `ConflictError`             | 409    | Duplicate instance UID on store            |
| `NotImplementedError`       | 501    | Endpoint exists but not yet implemented    |

All error responses share a common JSON shape:

```json
{
  "error": "NotFoundError",
  "message": "Study 1.2.3 not found",
  "status": 404
}
```

---

### Health Check

```
GET /health
```

Returns `200 OK` with:

```json
{ "status": "ok", "service": "dicomweb-server" }
```

## Examples

The `examples/` directory contains runnable examples:

```sh
npm run example
# or directly:
node examples/basic-usage.js
```

## Testing

Run the full test suite:

```sh
npm test
```

Run with coverage report:

```sh
npm run coverage
```

Tests use [Jest](https://jestjs.io/) and [supertest](https://github.com/ladjs/supertest). Integration tests drive the full Express app with a `MemoryBackend`; unit tests cover the backend in isolation.

## Project Structure

```
dicomweb-server/
├── package.json
├── jest.config.mjs
├── README.md
├── src/
│   ├── index.js                      # App factory + public exports
│   ├── server.js                     # HTTP server entry point
│   ├── errors.js                     # Custom error classes
│   ├── routers/
│   │   ├── stow-rs.js                # STOW-RS  POST /studies/:studyInstanceUID
│   │   ├── qido-rs.js                # QIDO-RS  GET /studies, GET /studies/:uid/series
│   │   └── wado-rs.js                # WADO-RS  GET /studies/:uid/series/:uid/instances/:uid
│   ├── middleware/
│   │   ├── errorHandler.js           # Centralized error handler
│   │   └── contentNegotiation.js     # Accept / Content-Type validation
│   └── backends/
│       ├── storage.js                # Abstract DicomStorage interface
│       └── memory.js                 # MemoryBackend implementation
├── examples/
│   └── basic-usage.js                # Runnable usage example
└── tests/
    ├── stow-rs.test.js
    ├── qido-rs.test.js
    ├── wado-rs.test.js
    └── backends/
        └── memory.test.js
```

## Dependencies

| Package   | Purpose                               |
|-----------|---------------------------------------|
| `express` | HTTP routing and middleware framework |

### Dev Dependencies

| Package     | Purpose                                   |
|-------------|-------------------------------------------|
| `jest`      | Test runner and assertion library         |
| `supertest` | HTTP integration testing for Express apps |

## License

MIT