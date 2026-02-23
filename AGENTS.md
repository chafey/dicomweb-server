## Javascript Project Structure

### Directory Structure
- Source code shall be placed in the `src` directory
- Example code shall be placed in the `examples` directory
- Test code shall be placed in the `tests` directory
- For projects with backend implementations, create a `src/backends` subdirectory
- For projects with backend-specific tests, create a `tests/backends` subdirectory

### Module System
- ES6 modules shall be used (type: "module" in package.json)
- All imports must include the `.js` file extension
- Use named exports for all public APIs
- Main entry point shall be `src/index.js`
- Re-export commonly used utilities and dependencies from main index for convenience

### Package Configuration
- Define `main` field pointing to `src/index.js`
- Define `exports` field with import/default paths
- Include `type: "module"` for ES6 module support
- List `keywords` relevant to the package functionality
- For monorepo packages, use `file:../package-name` for local dependencies

### Testing Framework
- Testing shall be done using Jest
- Test files shall be named with `.test.js` suffix
- Jest configuration shall be in `jest.config.js` or `jest.config.mjs`
- Use `NODE_OPTIONS=--experimental-vm-modules` for ES6 module support in test scripts
- Configure test environment as "node"
- Set testMatch to `**/tests/**/*.test.js`
- Configure coverage collection from `src/**/*.js`

### Code Organization
- Abstract interfaces/base classes shall be in separate files (e.g., `RangedIndexInterface.js`, `storage.js`)
- Backend implementations shall be in `src/backends/` directory
- Each backend shall be in its own file with descriptive name (e.g., `MemoryBackend.js`, `PailBackend.js`, `memory.js`, `filesystem.js`)
- Main index file shall export all public APIs including interfaces and implementations
- Provide factory functions or direct class exports for easy instantiation

### API Design
- Use async/await for asynchronous operations
- Return promises for async operations
- Use async generators for streaming/iterable results
- Provide custom error classes (e.g., `StorageError`) for domain-specific errors
- Support optional parameters for conditional operations (e.g., version checking with `cidOld`)
- Return boolean for operations that may fail due to business logic (not just throw)

### Documentation

#### README.md Structure
All documentation shall be placed in the README.md file with the following sections:
1. Package title and brief description
2. Features list (bullet points)
3. Installation instructions
4. Quick Start with basic usage examples
5. Usage Examples section with multiple practical scenarios
6. API Reference with all public methods documented
7. Examples section referencing the examples directory
8. Testing instructions
9. Project Structure overview
10. Dependencies list
11. License information

#### What NOT to Document
- Do not document changes to projects or APIs (no CHANGELOG.md)
- Do not document how to migrate from one version to the next (no MIGRATION.md)
- Do not document completion summary (no COMPLETION_SUMMARY.md)
- Do not include changes, migration or version history in README

#### Code Documentation
- Use JSDoc comments for all exported functions and classes
- Include `@param` tags with type information
- Include `@returns` tag with return type
- Include `@throws` tag when functions throw errors
- Provide `@example` blocks showing usage
- Add descriptive comments for complex algorithms or business logic

### Examples
- Each package should have at least one example file in `examples/` directory
- Example files should be runnable with `node examples/filename.js`
- Examples should demonstrate real-world usage patterns
- Examples should be self-contained and not require additional setup when possible
- Include npm script for running examples (e.g., `"example": "node examples/basic-usage.js"`)

### Error Handling
- Create custom error classes extending Error for domain-specific errors
- Provide meaningful error messages
- Use try-catch in async functions where appropriate
- Return false for business logic failures when appropriate (alternative to throwing)
- Document all error scenarios in README

### Best Practices
- Prefer composition over inheritance
- Use dependency injection for storage backends and adapters
- Provide both abstract interfaces and concrete implementations
- Support multiple backend implementations where appropriate
- Use meaningful variable and function names
- Keep functions focused and single-purpose
- Leverage modern JavaScript features (async/await, generators, destructuring)
