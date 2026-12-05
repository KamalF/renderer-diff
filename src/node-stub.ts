// Asciidoctor imports node:fs and node:path on first use, and falls back to
// the browser mode if the import fails. Without this module, the browser
// would try to load "node:fs/promises" as a URL, and log an error.
throw new Error('Node.js modules are not available in the browser');
