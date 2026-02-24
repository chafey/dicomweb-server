/**
 * @fileoverview UID remapper for DICOM de-identification.
 * Generates consistent replacement UIDs within a session using the 2.25.
 * (UUID-derived) OID arc, which does not require registration.
 */

/**
 * Creates a UID remapper that maintains a consistent mapping of original UIDs
 * to new UIDs within a single session.
 *
 * @param {Object} [options]
 * @param {string} [options.root='2.25.'] - OID root for generated UIDs
 * @returns {{ remap: (uid: string) => string, getMappings: () => Map<string,string>, clear: () => void }}
 */
export function createUidRemapper(options = {}) {
    const { root = "2.25." } = options;

    let seed = BigInt(Date.now()) * 1000000n + BigInt(Math.floor(Math.random() * 1000000));
    let counter = 0n;
    const mappings = new Map();

    /**
     * Returns a replacement UID for the given original. If the same original
     * UID is passed again, the previously generated replacement is returned.
     *
     * @param {string} originalUid
     * @returns {string} Replacement UID (max 64 characters)
     */
    function remap(originalUid) {
        const cached = mappings.get(originalUid);
        if (cached) return cached;

        counter += 1n;
        const numeric = seed + counter;
        let newUid = root + numeric.toString();

        // DICOM UIDs must be at most 64 characters
        if (newUid.length > 64) {
            newUid = newUid.slice(0, 64);
        }

        mappings.set(originalUid, newUid);
        return newUid;
    }

    /**
     * Returns a copy of the current UID mappings.
     * @returns {Map<string, string>}
     */
    function getMappings() {
        return new Map(mappings);
    }

    /**
     * Clears all cached mappings.
     */
    function clear() {
        mappings.clear();
        counter = 0n;
        seed = BigInt(Date.now()) * 1000000n + BigInt(Math.floor(Math.random() * 1000000));
    }

    return { remap, getMappings, clear };
}
