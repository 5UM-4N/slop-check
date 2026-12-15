// Which comment style a file uses, decided by its extension or name.

const STYLE_BY_EXTENSION = {
  slash: [
    'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'java', 'kt', 'kts', 'scala',
    'go', 'rs', 'swift', 'dart', 'c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx', 'cs',
    'php', 'groovy', 'gradle', 'zig', 'sol',
  ],
  hash: [
    'py', 'rb', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'yml', 'yaml', 'toml', 'tf', 'tfvars', 'r',
    'pl', 'pm', 'ex', 'exs', 'jl', 'dockerfile',
  ],
  dash: ['sql', 'lua', 'hs'],
  text: ['md', 'mdx', 'txt'],
};

function baseName(path) {
  return path.split('/').pop();
}

export function getExtension(path) {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function getRuleExtension(path) {
  const name = baseName(path);
  const extension = getExtension(path);
  if (name === 'Rakefile' || name === 'Gemfile' || ['rake', 'gemspec', 'ru'].includes(extension)) {
    return 'rb';
  }
  return extension === 'phtml' ? 'php' : extension;
}

export function getLanguage(path) {
  const name = baseName(path);
  if (name === 'Dockerfile' || name.startsWith('Dockerfile.')) {
    return { style: 'hash' };
  }
  const extension = getRuleExtension(path);
  for (const style of Object.keys(STYLE_BY_EXTENSION)) {
    if (STYLE_BY_EXTENSION[style].includes(extension)) {
      return { style };
    }
  }
  return null;
}

export function isTestFile(path) {
  const name = baseName(path);
  if (name.includes('.test.') || name.includes('.spec.')) {
    return true;
  }
  if (/_test\.(?:go|py)$/.test(name) || /^test_.*\.py$/.test(name) || /_spec\.rb$/.test(name)) {
    return true;
  }
  // pytest keeps `tests.py`, `conftest.py` and `order_tests.py` beside the code, and Cypress keeps
  // `.cy.ts` files anywhere. Jest and Vitest keep manual mocks in `__mocks__/`.
  if (/(?:^|_)tests\.py$/.test(name) || /^conftest\.py$/.test(name) || /\.cy\.[jt]sx?$/.test(name)) {
    return true;
  }
  // Rust keeps a unit test module in its own `tests.rs` or `test.rs` file beside the code (#148).
  if (/^tests?\.rs$/.test(name)) {
    return true;
  }
  // PHP projects that follow the Symfony layout keep their tests in Tests/.
  const folders = path.toLowerCase().split('/').slice(0, -1);
  return ['__tests__', '__mocks__', 'cypress', 'e2e', 'test', 'tests', 'spec'].some((folder) => folders.includes(folder));
}

const EXAMPLE_FOLDERS = ['example', 'examples', 'sample', 'samples', 'demo', 'demos', 'fixtures'];
const JVM_SOURCE_FOLDERS = ['java', 'kotlin', 'scala', 'groovy'];

export function isExampleFile(path) {
  const parts = baseName(path).toLowerCase().split('.');
  if (parts.includes('example') || parts.includes('sample')) {
    return true;
  }
  // Runnable samples live in a folder as often as in a named file: `examples/basic/index.js`,
  // `demo/app.js`, `fixtures/config.js`. They hold `YOUR_API_KEY` and print on purpose, so every
  // edit to one used to add findings (#73).
  const folders = path.toLowerCase().split('/').slice(0, -1);
  // Under `java/`, `kotlin/`, `scala/` or `groovy/` the folders are a package name.
  // `com/example/demo` is the default package of a new Spring Boot or Android app, not a sample.
  const packageStart = folders.findIndex((folder) => JVM_SOURCE_FOLDERS.includes(folder));
  const outsidePackage = packageStart === -1 ? folders : folders.slice(0, packageStart);
  return EXAMPLE_FOLDERS.some((folder) => outsidePackage.includes(folder));
}
