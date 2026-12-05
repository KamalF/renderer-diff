import '@gerritcodereview/typescript-api/gerrit';

// Gerrit 3.15 shows a rich diff of Markdown files. The plugin adds a rich
// diff of AsciiDoc files and the Mermaid diagrams in the next commits.
window.Gerrit?.install(() => {});
