// How the Markdown files are checked: npm run lint:md
export default {
  plugins: [
    'gfm',
    'preset-lint-consistent',
    'preset-lint-recommended',
    // Tables are written as is easiest to read in the file.
    ['lint-table-cell-padding', false],
    // Links between files, and to headings in them. Addresses on the web are not opened.
    ['validate-links', { repository: 'jeremy-nightcurrentlabs/atlas-ai-command' }],
  ],
};
