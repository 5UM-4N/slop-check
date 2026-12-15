import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLanguage, isTestFile, isExampleFile } from '../src/languages.js';

test('getLanguage knows slash-comment languages', () => {
  for (const path of ['a.ts', 'src/a.go', 'lib/a.dart', 'A.Java', 'widget.cxx', 'widget.hh', 'widget.hxx', 'build.gradle', 'view.phtml', 'main.zig', 'Cart.sol']) {
    assert.deepEqual(getLanguage(path), { style: 'slash' }, path);
  }
});

test('getLanguage knows hash-comment languages and Dockerfiles', () => {
  for (const path of ['a.py', '.github/ci.yml', 'Dockerfile', 'Dockerfile.dev', 'Dockerfile.prod', 'deploy/api.dockerfile', 'Foo.pm', 'tasks.rake', 'Rakefile', 'Gemfile', 'prod.tfvars', 'Cart.ps1', 'module.psm1', 'cart.jl']) {
    assert.deepEqual(getLanguage(path), { style: 'hash' }, path);
  }
});

test('getLanguage knows dash-comment and text files', () => {
  assert.deepEqual(getLanguage('db/q.sql'), { style: 'dash' });
  assert.deepEqual(getLanguage('README.md'), { style: 'text' });
});

test('recognizes gem specifications and Rack configuration as hash-comment files', () => {
  for (const path of ['pkg/example.gemspec', 'config.ru']) {
    assert.deepEqual(getLanguage(path), { style: 'hash' });
  }
});

test('getLanguage returns null for unknown files', () => {
  assert.equal(getLanguage('a.xyz'), null);
  assert.equal(getLanguage('Makefile'), null);
});

test('isTestFile', () => {
  for (const path of ['a.test.js', 'src/a.spec.ts', '__tests__/a.js', 'test/a.js', 'pkg/tests/a.py']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/latest.js'), false);
  assert.equal(isTestFile('src/contest/a.js'), false);
});

test('isTestFile matches test folders in any case', () => {
  for (const path of ['Tests/FooTest.php', 'src/Tests/Unit/BarTest.php', 'Spec/a.rb']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/Latest/a.js'), false);
  assert.equal(isTestFile('src/Contest/a.js'), false);
  assert.equal(isTestFile('Tests.php'), false);
});

test('isTestFile knows the pytest, Cypress and manual-mock layouts', () => {
  for (const path of ['shop/tests.py', 'shop/conftest.py', 'shop/order_tests.py', 'src/login.cy.ts', 'src/login.cy.jsx', 'src/api/__mocks__/client.ts', 'cypress/e2e/login.ts', 'cypress/support/commands.ts', 'e2e/app/flow.ts']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['src/contest.py', 'src/latest.py', 'src/cycle.ts', 'src/mocks/client.ts', 'src/tests-helper.py', 'werkzeug/test.py', 'Tests.php']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isTestFile knows Rust unit test module files (#148)', () => {
  for (const path of ['src/parser/tests.rs', 'src/test.rs']) {
    assert.equal(isTestFile(path), true, path);
  }
  for (const path of ['src/latest.rs', 'src/contest.rs', 'src/tests_helper.rs', 'src/lib.rs']) {
    assert.equal(isTestFile(path), false, path);
  }
});

test('isExampleFile', () => {
  assert.equal(isExampleFile('.env.example'), true);
  assert.equal(isExampleFile('config/app.sample.json'), true);
  assert.equal(isExampleFile('src/examples.js'), false);
  // A runnable sample lives in a folder as often as in a named file (#73).
  for (const path of ['examples/basic/index.js', 'demo/app.js', 'fixtures/config.js', 'samples/a.js', 'demos/a.js', 'example/a.js', 'app/Example/Thing.ts']) {
    assert.equal(isExampleFile(path), true, path);
  }
  assert.equal(isExampleFile('src/examples-list.js'), false);
  assert.equal(isExampleFile('src/exampleThing.js'), false);
  // Under java/ or kotlin/ the folders are a package name, and com.example is a real app's package.
  assert.equal(isExampleFile('src/main/java/com/example/demo/DemoApplication.java'), false);
  assert.equal(isExampleFile('app/src/main/kotlin/com/example/myapp/MainActivity.kt'), false);
  assert.equal(isExampleFile('examples/java/com/acme/Main.java'), true);
});

test('isTestFile knows Go, Python and Ruby test layouts', () => {
  for (const path of ['pkg/user_test.go', 'tests_x/test_user.py', 'app/user_test.py', 'spec/user_spec.rb', 'lib/user_spec.rb']) {
    assert.equal(isTestFile(path), true, path);
  }
  assert.equal(isTestFile('src/contest.py'), false);
});
