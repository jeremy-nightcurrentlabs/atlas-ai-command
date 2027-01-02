// What a commit message has to look like. CONTRIBUTING.md says it in words.
export default {
  extends: ['@commitlint/config-conventional'],
  // The text below the first line of Dependabot's commits is a list made by a machine, with long addresses in it.
  ignores: [(message) => message.includes('Signed-off-by: dependabot[bot]')],
  rules: {
    // GitHub cuts a longer one off.
    'header-max-length': [2, 'always', 72],
    // Long addresses may stand in the text.
    'body-max-line-length': [0],
    'footer-max-line-length': [0],
  },
};
