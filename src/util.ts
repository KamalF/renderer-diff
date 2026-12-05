export function isAsciidocPath(path: string | undefined): boolean {
  return /\.(adoc|asciidoc)$/i.test(path ?? '');
}

// An image loads only from a data: URI. A request to a URL would tell its
// host who opens the change, and a request to the Gerrit host (or a relative
// path, which resolves against the Gerrit page) carries the session cookie.
// The rich diff shows the alt text instead, as a link for a web URL.
export function isLoadableImage(src: string): boolean {
  return /^data:image\/(png|jpeg|gif|webp);/i.test(src);
}

export function isWebUrl(src: string): boolean {
  return /^https?:/i.test(src);
}
