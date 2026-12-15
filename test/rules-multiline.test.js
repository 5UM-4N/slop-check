import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { RULES } from '../src/rules.js';
import { checkFile } from '../src/check.js';

const DEFAULT_RULES = new Set(RULES.filter((rule) => rule.defaultOn).map((rule) => rule.id));

// Lines are given as [lineNumber, text] so tests can leave gaps between them.
function ruleIds(path, numberedLines) {
  const lines = numberedLines.map(([number, text]) => ({ number, text }));
  return checkFile({ path, lines }, DEFAULT_RULES).map((finding) => finding.rule);
}

function lines(...texts) {
  return texts.map((text, index) => [index + 1, text]);
}

describe('empty-catch', () => {
  test('flags swallowed errors', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.js', lines('} catch (err) {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.py', lines('except: pass')).includes('empty-catch'));
    assert.ok(ruleIds('a.py', lines('except Exception:', '    pass')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil { }')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err != nil {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err := write(); err != nil {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.go', lines('if err := read(); err != nil {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.java', lines('} catch (Exception e)', '{', '}')).includes('empty-catch'));
  });
  test('leaves deliberate ignores alone (calibration)', () => {
    assert.ok(!ruleIds('a.ts', lines('try { a() } catch {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.py', lines('except ImportError:', '    pass')).includes('empty-catch'));
    assert.ok(!ruleIds('a.py', lines('except StopIteration: pass')).includes('empty-catch'));
  });
  test('leaves a catch whose name says the error is dropped on purpose (#74)', () => {
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (_) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (_error) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (ignored) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.java', lines('    try { stream.close(); } catch (IOException ignored) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.kt', lines('  try { stream.close() } catch (_: IOException) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('try { return JSON.parse(text); } catch (ignore) {}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.java', lines('} catch (IOException ignored) {', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.dart', lines('  } catch (_, stack) {}')).includes('empty-catch'));
  });
  test('still flags a catch that names a real error (#74)', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.js', lines('} catch (error) {', '}')).includes('empty-catch'));
    assert.ok(ruleIds('a.java', lines('try { close(); } catch (IOException e) {}')).includes('empty-catch'));
    assert.ok(ruleIds('a.kt', lines('fun run() { try { close() } catch (e: IOException) {} }')).includes('empty-catch'));
    assert.ok(ruleIds('a.dart', lines('  } catch (e, _) {}')).includes('empty-catch'));
  });
  test('leaves deliberate PHP catch names alone (#135)', () => {
    for (const name of ['$ignore', '$ignored', '$_', '$_error']) {
      assert.ok(!ruleIds('a.php', lines(`} catch (Exception ${name}) {}`)).includes('empty-catch'), name);
      assert.ok(!ruleIds('a.php', lines(`} catch (Throwable ${name}) {`, '}')).includes('empty-catch'), name);
    }
  });
  test('leaves deliberate C++ catch names alone (#135)', () => {
    for (const params of [
      'const std::exception& ignored',
      'std::exception &ignored',
      'std::exception *ignored',
      'const std::exception& ignore',
      'const std::exception& _error',
    ]) {
      assert.ok(!ruleIds('a.cpp', lines(`} catch (${params}) {}`)).includes('empty-catch'), params);
      assert.ok(!ruleIds('a.cpp', lines(`} catch (${params}) {`, '}')).includes('empty-catch'), params);
    }
  });
  test('still flags real PHP and C++ catch names (#135)', () => {
    for (const [path, params] of [
      ['a.php', 'Exception $e'],
      ['a.cpp', 'const std::exception& e'],
      ['a.cpp', 'std::exception &error'],
      ['a.cpp', 'std::ignored& error'],
    ]) {
      assert.ok(ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), params);
      assert.ok(ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), params);
    }
  });
  test('leaves type-only catches alone in C++, C# and PHP (#137)', () => {
    for (const [path, params] of [
      ['a.cpp', '...'],
      ['a.cpp', 'const std::exception&'],
      ['a.cpp', 'std::exception'],
      ['a.cs', 'IOException'],
      ['a.php', 'Exception'],
    ]) {
      assert.ok(!ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), `${path}: ${params}`);
      assert.ok(!ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), `${path}: ${params}`);
    }
  });
  test('still flags named catches in C++, C#, PHP, JS and Dart (#137)', () => {
    for (const [path, params] of [
      ['a.cpp', 'const std::exception& e'],
      // A name written right after the & or * is still a name (#144).
      ['a.cpp', 'std::exception&e'],
      ['a.cpp', 'std::exception*e'],
      ['a.cs', 'IOException e'],
      ['a.php', 'Exception $e'],
      ['a.js', 'e'],
      ['a.dart', 'e'],
    ]) {
      assert.ok(ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch'), `${path}: ${params}`);
      assert.ok(ruleIds(path, lines(`} catch (${params}) {`, '}')).includes('empty-catch'), `${path}: ${params}`);
    }
  });
  test('reads a catch type with a comma inside its template arguments as one type (#141)', () => {
    const flagged = (path, params) => ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch');
    assert.ok(flagged('a.cpp', 'const std::pair<int, int>& e'));
    assert.ok(flagged('a.cs', 'MyEx<A, B> e'));
    assert.ok(!flagged('a.cpp', 'const std::pair<int, int>& ignored'));
    assert.ok(!flagged('a.cpp', 'const std::pair<int, int>&'));
    // Dart still reads the first of its two names.
    assert.ok(flagged('a.dart', 'e, _'));
    assert.ok(!flagged('a.dart', '_, stack'));
  });
  test('reads a generic catch type with a comma but no name as deliberate (#149)', () => {
    const flagged = (path, params) => ruleIds(path, lines(`} catch (${params}) {}`)).includes('empty-catch');
    assert.ok(!flagged('a.cpp', 'std::pair<int, int>'));
    assert.ok(!flagged('a.cs', 'MyEx<A, B>'));
    // The named forms are still flagged.
    assert.ok(flagged('a.cpp', 'std::pair<int, int>& e'));
    assert.ok(flagged('a.cs', 'MyEx<A, B> e'));
    // A name glued to the closing `>`, and a shift that leaves the brackets unbalanced.
    assert.ok(flagged('a.cpp', 'std::pair<int, int>e'));
    assert.ok(flagged('a.cs', 'MyEx<A,B>e'));
    assert.ok(flagged('a.cpp', 'Error<1 << 2> e'));
  });
  test('leaves handled errors alone', () => {
    assert.ok(!ruleIds('a.js', lines('} catch (e) { log(e) }')).includes('empty-catch'));
    assert.ok(!ruleIds('a.js', lines('} catch (e) {', '  log(e);')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil { return err }')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil {', '  return err')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err := run(); err != nil {', '  return err')).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', lines('if err != nil {', '} else {', '  fallback()', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  Log(e);', '}')).includes('empty-catch'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  // ignore: not found yet', '}')).includes('empty-catch'));
  });
  test('needs the closing line to be added right below', () => {
    assert.ok(!ruleIds('a.js', [[3, '} catch (err) {'], [9, '}']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.go', [[3, 'if err != nil {'], [9, '}']]).includes('empty-catch'));
  });

  test('flags empty promise handlers in JavaScript and TypeScript', () => {
    const handlers = [
      ['fetchUser(id).catch(() => {});'],
      ['save(user).catch((err) => {});'],
      ['load().catch(function () {});'],
      ['load().catch(err => {', '});'],
      ['await fetchUser(id).catch(() => {});'],
      ['}).catch(() => {', '});'],
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(ruleIds(path, lines(...handler)).includes('empty-catch'), `${path} ${handler[0]}`);
      }
    }
  });

  test('does not flag promise handlers with behavior or a comment', () => {
    const handlers = [
      ['fetchUser(id).catch(handleError);'],
      ["fetchUser(id).catch((err) => logger.warn('user.fetch_failed', { err }));"],
      ['fetchUser(id).catch(() => null);'],
      ['load().catch(() => ({}));'],
      ['load().catch(function () { return null; });'],
      ['// The next sync retries the save.', 'save(user).catch(() => {});'],
      ['save(user).catch(() => {', '  // The next sync retries the save.', '});'],
      ['save(user).catch(() => {}); // The next sync retries the save.'],
      ['save(user).catch(function () {}); // The next sync retries the save.'],
      ['save(user).catch(() => {', '}); // The next sync retries the save.'],
      ['save(user); /* Avoid .catch(() => {}) here. */'],
      ['save(user);// Avoid .catch(() => {}) here.'],
      ['const help = "Avoid .catch(() => {}) here.";'],
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(!ruleIds(path, lines(...handler)).includes('empty-catch'), `${path} ${handler[0]}`);
      }
    }
    assert.ok(!ruleIds('a.js', [[3, 'load().catch(() => {'], [9, '});']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.kt', lines('load().catch(() => {});')).includes('empty-catch'));
  });

  test('leaves held promises and used promise results alone', () => {
    const handlers = [
      'this.promise.catch(() => {});',
      'lazyRoutePromise?.catch(() => {});',
      'this.$initialConnection.catch(() => {});',
      'options.catch == null || options.catch(() => {});',
      'promise = Promise.reject().catch(() => {});',
      'return this.capability.promise.catch(() => {});',
      'yield fetchUser(id).catch(() => {});',
      'const stats = await Promise.all(files.map((file) => fsp.stat(file).catch(() => {})));',
      'items.forEach((item) => save(item).catch(() => {}));',
      'Fake.catch(function () {});',
    ];
    for (const path of ['a.js', 'a.jsx', 'a.ts', 'a.tsx']) {
      for (const handler of handlers) {
        assert.ok(!ruleIds(path, lines(handler)).includes('empty-catch'), `${path} ${handler}`);
      }
    }
  });

  test('flags empty Ruby rescue blocks', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('rescue => e', 'end'));
    assert.ok(flagged('rescue', 'end'));
    assert.ok(flagged('rescue StandardError', 'end'));
    assert.ok(flagged('rescue StandardError => e', 'end'));
    assert.ok(flagged('rescue Exception => e', 'end'));
    assert.ok(flagged('rescue ::StandardError => e', 'end'));
    assert.ok(flagged('  rescue => e', '  end'));
  });

  test('checks rescues in files with alternate Ruby names', () => {
    for (const path of ['tasks/build.rake', 'pkg/Rakefile', 'Gemfile', 'pkg.gemspec', 'config.ru']) {
      assert.ok(ruleIds(path, lines('rescue', 'end')).includes('empty-catch'), path);
      assert.ok(!ruleIds(path, lines('rescue', '  raise', 'end')).includes('empty-catch'), path);
    }
  });
  test('flags Ruby rescue blocks with only blank lines in them', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('rescue => e', '', 'end'));
    assert.ok(flagged('rescue => e', '', '', 'end'));
    assert.ok(flagged('rescue Exception', '', '', '', 'end'));
  });
  test('flags Ruby rescue and end on one line', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(flagged('begin; charge(card); rescue; end'));
    assert.ok(flagged('begin; charge(card); rescue => e; end'));
    assert.ok(flagged('begin; charge(card); rescue StandardError => e; end'));
  });
  test('leaves named Ruby error classes and commented rescues alone (calibration)', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('rescue LoadError', 'end'));
    assert.ok(!flagged('rescue LoadError', '  # optional dependency', 'end'));
    assert.ok(!flagged('rescue Errno::ENOENT => e', '  # the file may not exist yet', 'end'));
    assert.ok(!flagged('rescue Errno::ENOENT, Errno::EACCES', 'end'));
    assert.ok(!flagged('rescue *RETRYABLE_ERRORS', 'end'));
    assert.ok(!flagged('begin; require "json"; rescue LoadError; end'));
    assert.ok(!flagged('rescue', '  # best effort, ignore network errors', 'end'));
    assert.ok(!flagged('rescue => e # expected when disconnected', 'end'));
    assert.ok(!flagged('rescue => @setup_exception', 'end'));
    assert.ok(!flagged('rescue StandardError', '  nil', 'end'));
  });
  test('leaves Ruby rescue blocks that do something alone', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('rescue => e', '  logger.error(e)', 'end'));
    assert.ok(!flagged('rescue => e', '', '  raise', 'end'));
    assert.ok(!flagged('rescue StandardError => e', '  # report it', '  notify(e)', 'end'));
    assert.ok(!flagged('rescue => e', '  nil', '  retry_later', 'end'));
    assert.ok(!flagged('rescue => e', 'else', 'end'));
    assert.ok(!flagged('rescue => e', 'ensure', 'end'));
    assert.ok(!flagged('rescue => e', '  handle(e)', 'end'));
    assert.ok(!flagged('begin; charge(card); rescue => e; log(e); end'));
  });
  test('leaves inline Ruby rescue modifiers and lookalikes alone', () => {
    const flagged = (...texts) => ruleIds('a.rb', lines(...texts)).includes('empty-catch');
    assert.ok(!flagged('value = Integer(input) rescue nil'));
    assert.ok(!flagged('Integer(input) rescue nil', 'end'));
    assert.ok(!flagged('name = user.name rescue "unknown"', 'end'));
    assert.ok(!flagged('# rescue => e', 'end'));
    assert.ok(!flagged('puts "rescue => e"', 'end'));
    assert.ok(!flagged('rescue_from StandardError, with: :handle', 'end'));
    assert.ok(!flagged('rescue => e'));
  });
  test('needs the Ruby end to be added in an unbroken run below the rescue', () => {
    assert.ok(!ruleIds('a.rb', [[3, 'rescue => e'], [9, 'end']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.rb', [[3, 'rescue => e'], [4, ''], [9, 'end']]).includes('empty-catch'));
    assert.ok(!ruleIds('a.rb', lines('rescue => e', '', '', '', '', 'end')).includes('empty-catch'));
  });
  test('only reads rescue in Ruby files', () => {
    for (const path of ['a.js', 'a.ts', 'a.py', 'a.go', 'a.sh', 'a.md']) {
      assert.ok(!ruleIds(path, lines('rescue => e', 'end')).includes('empty-catch'), path);
      assert.ok(!ruleIds(path, lines('rescue StandardError', '', 'end')).includes('empty-catch'), path);
    }
  });
  test('Ruby files do not read JavaScript catch blocks', () => {
    assert.ok(!ruleIds('a.rb', lines('catch(:done) {}')).includes('empty-catch'));
  });
});

describe('catch-rethrow', () => {
  test('flags catch blocks that only rethrow', () => {
    assert.ok(ruleIds('a.js', lines('} catch (e) { throw e; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.js', lines('} catch (error) {', '  throw error;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.py', lines('except ValueError as e:', '    raise')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.py', lines('except ValueError as e:', '    raise e')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw e;', '}')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e) { throw; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (e) { throw; }')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (e) {', '  throw;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.cs', lines('} catch (Exception e) {', '  throw;')).includes('catch-rethrow'));
    assert.ok(ruleIds('a.java', lines('} catch (IOException e) {', '  throw e;', '} finally {')).includes('catch-rethrow'));
  });
  test('preserves a rethrow before a sibling Python handler', () => {
    for (const statement of ['raise', 'raise e']) {
      const block = ['  except PermissionError as e:', '    ' + statement];
      for (const handler of ['  except OSError:', '  except:']) {
        assert.ok(!ruleIds('a.py', lines(...block, handler)).includes('catch-rethrow'));
      }
      for (const clause of ['  else:', '  finally:', 'except OSError:']) {
        assert.ok(ruleIds('a.py', lines(...block, clause)).includes('catch-rethrow'));
      }
    }
    assert.ok(!ruleIds('a.py', lines('  except PermissionError:', '    raise', '', '  # anything else', '  except OSError:')).includes('catch-rethrow'));
  });
  test('leaves wrapped errors alone', () => {
    assert.ok(!ruleIds('a.js', lines('} catch (e) { throw new AppError(e) }')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.py', lines('except KeyError as e:', '    raise ValueError("bad")')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (Exception e)', '{', '  throw new AppError(e);', '}')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.js', lines('} catch (e) {', '  throw other;')).includes('catch-rethrow'));
  });
  test('leaves a rethrow that lets one error type skip a later catch (calibration)', () => {
    assert.ok(!ruleIds('a.java', lines('} catch (RuntimeException e) {', '  throw e;', '} catch (Exception e) {')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.java', lines('catch (IOException e)', '{', '  throw e;', '}', 'catch (Exception e) {')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('catch (OperationCanceledException)', '{', '  throw;', '}', 'catch (Exception e)')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (OperationCanceledException) { throw; }', 'catch (Exception e)')).includes('catch-rethrow'));
    assert.ok(!ruleIds('a.cs', lines('} catch (OperationCanceledException) { throw; } catch (Exception e) { Log(e); }')).includes('catch-rethrow'));
  });
});

describe('restating-comment', () => {
  test('flags comments that repeat the next line', () => {
    assert.ok(ruleIds('a.js', lines('// increment the counter', 'counter++;')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// get user by id', 'const user = getUserById(id);')).includes('restating-comment'));
    assert.ok(ruleIds('a.py', lines('# return the result', 'return result')).includes('restating-comment'));
  });
  test('leaves comments that explain why alone', () => {
    assert.ok(!ruleIds('a.js', lines('// retry because the gateway drops the first call', 'retry();')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// get the user record and the account record', 'const user = getUser(id);')).includes('restating-comment'));
  });
  test('leaves section labels and commented-out code alone (calibration)', () => {
    assert.ok(!ruleIds('a.js', lines('// view', 'if (!view) {')).includes('restating-comment'));
    assert.ok(!ruleIds('a.sh', lines('# \u2500\u2500\u2500 USER ROLES \u2500\u2500\u2500', 'user_roles) list_user_roles ;;')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// ===== user roles =====', 'const userRoles = listUserRoles();')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// -- User Roles --', 'userRoles: [')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// content-type', "if (!this.get('Content-Type')) {")).includes('restating-comment'));
    assert.ok(!ruleIds('a.py', lines("# source_suffix = ['.rst', '.md']", 'source_suffix = ".rst"')).includes('restating-comment'));
    assert.ok(!ruleIds('a.go', lines('// Test active help config for a flag', 'activeHelpCfg = "a config for a flag"')).includes('restating-comment'));
  });
  test('leaves Go doc comments and multi-line comments alone (calibration)', () => {
    assert.ok(!ruleIds('a.go', lines('// SetHelpCommand sets help command.', 'func (c *Command) SetHelpCommand(cmd *Command) {')).includes('restating-comment'));
    assert.ok(!ruleIds('a.go', lines('// flags is full set of flags.', 'flags *flag.FlagSet')).includes('restating-comment'));
    assert.ok(ruleIds('a.go', lines('// set TraverseChildren to true on the root cmd', 'rootCmd.TraverseChildren = true')).includes('restating-comment'));
    assert.ok(ruleIds('a.js', lines('// load the user', 'const user = loadUser(id);')).includes('restating-comment'));
    assert.ok(!ruleIds('a.js', lines('// The session expires after one hour, so', '// load the user', 'const user = loadUser(id);')).includes('restating-comment'));
  });
  test('needs the code line to be added right below', () => {
    assert.ok(!ruleIds('a.js', [[1, '// return the result'], [5, 'return result;']]).includes('restating-comment'));
  });
});

describe('lines that start with * outside a block comment (#34)', () => {
  test('a continued expression after a code line is code', () => {
    assert.deepEqual(ruleIds('a.go', lines('total := price', '\t* quantity // TODO: implement')), ['placeholder-code']);
    assert.deepEqual(ruleIds('a.js', lines('const total = price', '  * console.debug(total);')), ['debug-leftover']);
  });

  test('doc comment lines are still comments', () => {
    assert.deepEqual(ruleIds('a.js', lines('/**', ' * console.debug(total);', ' */', 'function a() {}')), []);
    assert.deepEqual(ruleIds('a.c', lines('/*', '*out = console.debug(x);', '*/')), []);
    // With no line above to read, a * line may sit inside a block the change did not touch.
    assert.deepEqual(ruleIds('a.js', [[12, ' * console.debug(total);']]), []);
    assert.deepEqual(ruleIds('a.js', [[3, 'const a = 1; // set'], [12, ' * console.debug(total);']]), []);
  });
});

describe('Perl POD and __END__/__DATA__ documentation', () => {
  test('skips code rules inside POD blocks and after __END__ or __DATA__', () => {
    assert.deepEqual(
      ruleIds('tool.pl', lines(
        '#!/usr/bin/perl',
        'use strict;',
        'use warnings;',
        'print "done\\n";',
        '__END__',
        '=head1 SYNOPSIS',
        '    use My::Tool;',
        '    my $tool = My::Tool->new;',
        '    # your code here',
        '=cut',
      )),
      [],
    );
    assert.deepEqual(
      ruleIds('lib/Tool.pm', lines(
        'package Tool;',
        '__DATA__',
        '# ... rest of the class here',
      )),
      [],
    );
  });

  test('flags code outside POD, including code after =cut', () => {
    assert.deepEqual(
      ruleIds('lib/Tool.pm', lines(
        '=head1 SYNOPSIS',
        '    # your code here',
        '=cut',
        'sub run {',
        '    # your code here',
        '}',
      )),
      ['placeholder-code'],
    );
  });

  test('does not treat =head1 or __END__ as POD in non-Perl files', () => {
    assert.deepEqual(
      ruleIds('script.rb', lines('=head1 SYNOPSIS', '# your code here', '=cut')),
      ['placeholder-code'],
    );
  });
});

describe('comments inside multiline strings (#67)', () => {
  for (const [path, opener] of [
    ['prompt.js', 'const prompt = `'],
    ['prompt.ts', 'const prompt: string = `'],
    ['query.go', 'var query = `'],
  ]) {
    test(`ignores string content in ${path} but reads the comment after the closing backtick`, () => {
      const body = [opener, "// I'll write the answer here", '/* TODO: implement'];
      assert.deepEqual(ruleIds(path, lines(...body, '`')), []);
      assert.deepEqual(ruleIds(path, lines(...body, '` // Let me know the total')), ['narration-comment']);
    });
  }

  for (const quote of ['"""', "'''"]) {
    test(`ignores Python string content between ${quote} delimiters`, () => {
      const body = [
        `PROMPT = ${quote}`,
        '# I have a list of users',
        `Include a \\${quote} delimiter`,
        '# Let me know the total',
      ];
      assert.deepEqual(ruleIds('prompt.py', lines(...body, quote)), []);
      assert.deepEqual(ruleIds('prompt.py', lines(...body, `${quote} # Let me check`)), ['narration-comment']);
    });
  }

  test('an escaped backtick does not close a JavaScript template', () => {
    assert.deepEqual(ruleIds('prompt.js', lines(
      'const prompt = `',
      'Include a \\` character',
      '// Let me check',
      '`;',
    )), []);
  });

  test('reads real comments inside template interpolations, not comments in nested templates', () => {
    assert.deepEqual(ruleIds('prompt.ts', lines(
      'const prompt = `Outer ${wrap({ value: `Inner',
      '// TODO: implement',
      '` })',
      '// Let me check the interpolation',
      ')}',
      '// TODO: implement',
      '`;',
    )), ['narration-comment']);
  });

  test('a backslash before a Go raw string delimiter does not escape it', () => {
    assert.deepEqual(ruleIds('query.go', lines(
      'var query = `SELECT 1',
      '\\` // Let me check',
    )), ['narration-comment']);
  });

  test('delimiters in comments, ordinary strings and regexes do not open multiline strings', () => {
    assert.deepEqual(ruleIds('prompt.js', lines(
      '/*',
      ' * A backtick: `',
      ' */',
      'const tick = "`";',
      'const pattern = /[`]/;',
      'const x = 1; /* ` */ // `',
      'const y = 2; /*',
      'A backtick: `',
      '*/',
      '// Let me check',
    )), ['narration-comment']);
    assert.deepEqual(ruleIds('prompt.py', lines(
      'quote = \'"""\' # """',
      '# Let me check',
    )), ['narration-comment']);
  });
});

describe('comments inside Ruby and shell heredocs (#180)', () => {
  function findings(path, ...texts) {
    const numbered = lines(...texts).map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines: numbered }, DEFAULT_RULES)
      .map((finding) => `${finding.rule}:${finding.line}`);
  }

  for (const path of ['notes.rb', 'run.sh', 'run.bash', 'run.zsh']) {
    test(`ignores heredoc content and reads later comments in ${path}`, () => {
      assert.deepEqual(findings(path,
        path.endsWith('.rb') ? 'text = <<~EOS' : 'cat <<EOF',
        '  # Let me check the total',
        path.endsWith('.rb') ? 'EOS' : 'EOF',
        '# Let me check the total',
      ), ['narration-comment:4']);
      for (const quote of ['', "'", '"']) {
        assert.deepEqual(findings(path,
          `cat <<${quote}END${quote} # Let me check`,
          '# Let me check', 'END', '# Let me check',
        ), ['narration-comment:1', 'narration-comment:4']);
      }
    });

    test(`does not open heredocs inside strings or comments in ${path}`, () => {
      // In shell, `items << item` opens a heredoc, so the shift there is arithmetic.
      assert.deepEqual(findings(path,
        path.endsWith('.rb') ? 'items << item' : 'echo $((a << b))',
        'echo "<<EOF"',
        "echo '<<EOF'",
        '# <<EOF',
        '# Let me check',
      ), ['narration-comment:5']);
      // Ruby strings are read one line at a time (see the regex test below).
      if (path !== 'notes.rb') {
        assert.deepEqual(findings(path,
          'echo "opening', '<<EOF', 'closing"', '# Let me check',
        ), ['narration-comment:4']);
      }
    });
  }

  test('a quote in a Ruby regex does not hide the comments below it', () => {
    assert.deepEqual(findings('notes.rb',
      'ok = str.match?(/["\\\\]/)', "rule %r/'/, Str", '# Let me check',
    ), ['narration-comment:3']);
  });

  test('a shift does not open a heredoc', () => {
    assert.deepEqual(findings('notes.rb', 'x = a<<b', 'y = 1', '# Let me check'), ['narration-comment:3']);
    assert.deepEqual(findings('run.sh', 'echo $((1<<n))', 'x=1', '# Let me check'), ['narration-comment:3']);
  });

  test('shell heredocs may put a space or a backslash before the word', () => {
    for (const opener of ['cat << EOF', 'cat <<\\EOF', "cat <<- 'EOF'"]) {
      assert.deepEqual(findings('run.sh', opener, '# Let me check', 'EOF', '# Let me check'), ['narration-comment:4'], opener);
    }
  });

  test('a backslash in shell single quotes does not escape the closing quote', () => {
    assert.deepEqual(findings('run.sh', "x='\\'", '# Let me check'), ['narration-comment:2']);
  });

  test('respects Ruby indentation and queues multiple heredocs', () => {
    assert.deepEqual(findings('notes.rb',
      'text = [<<-ONE, <<~TWO]', '# Let me check', '  ONE',
      '# Let me check', '\tTWO', '# Let me check',
    ), ['narration-comment:6']);
    assert.deepEqual(findings('notes.rb',
      'text = <<END', ' END', '# Let me check', 'END', '# Let me check',
    ), ['narration-comment:5']);
  });

  test('shell <<- accepts tabs but not spaces before the terminator', () => {
    assert.deepEqual(findings('run.sh',
      'cat <<-EOF', ' EOF', '# Let me check', '\tEOF', '# Let me check',
    ), ['narration-comment:5']);
    assert.deepEqual(findings('run.sh',
      'cat <<EOF', '\tEOF', '# Let me check', 'EOF', '# Let me check',
    ), ['narration-comment:5']);
  });

  test('shift operators, here strings and escaped delimiters do not open heredocs', () => {
    assert.deepEqual(findings('run.sh',
      'echo $((x << 2))', 'cat <<<EOF', 'echo \\<<EOF', '# Let me check',
    ), ['narration-comment:4']);
  });

  test('shell hash characters inside words do not hide later comments or heredocs', () => {
    assert.deepEqual(findings('run.sh',
      'echo $# # Let me check', 'echo name#part <<EOF', '# Let me check', 'EOF', '# Let me check',
    ), ['narration-comment:1', 'narration-comment:5']);
  });

  test('gaps reset heredoc state without source context', () => {
    assert.deepEqual(ruleIds('run.sh', [[1, 'cat <<EOF'], [3, '# Let me check']]), ['narration-comment']);
  });
});

describe('Python docstrings (#38)', () => {
  function findings(path, numberedLines) {
    const lines = numberedLines.map(([number, text]) => ({ number, text }));
    return checkFile({ path, lines }, DEFAULT_RULES).map((finding) => `${finding.rule}:${finding.line}`);
  }

  test('flags disclaimers, narration and placeholders in single-line and multi-line docstrings', () => {
    assert.deepEqual(
      findings('users.py', lines(
        'def get_user(user_id):',
        '    """In a real application you would cache this."""',
        '    return db.get(user_id)',
        '',
        'def get_team(',
        '    team_id: int,',
        ') -> Team:',
        "    '''Load a team.",
        '',
        "    Here is the updated function with the retry.",
        "    '''",
        '    return db.get(team_id)',
        '',
        'class Cache:',
        '    r"""',
        '    ... rest of the class remains the same',
        '    """',
      )),
      ['disclaimer-comment:2', 'narration-comment:10', 'placeholder-code:16'],
    );
  });

  test('reads a module docstring at the top of the file', () => {
    assert.deepEqual(
      findings('tool.py', lines(
        '#!/usr/bin/env python3',
        '"""Command line tool.',
        '',
        'Note: in production you would want to add proper error handling.',
        '"""',
        'import sys',
      )),
      ['disclaimer-comment:4'],
    );
  });

  test('does not read doctest lines as code', () => {
    assert.deepEqual(
      findings('greet.py', lines(
        'def greet(name):',
        '    """Greet someone.',
        '',
        '    >>> print("here")',
        '    ... ',
        '    here',
        '    """',
        '    return name',
      )),
      [],
    );
  });

  test('leaves short docstrings above the code they document alone', () => {
    assert.deepEqual(
      findings('text.py', lines(
        '    def spans(self, spans):',
        '        """Set spans."""',
        '        self._spans = spans[:]',
      )),
      [],
    );
  });

  test('keeps other triple-quoted strings as code', () => {
    assert.deepEqual(
      findings('queries.py', lines(
        'NOTE = """In a real application you would cache this."""',
        'def run():',
        '    x = 1',
        '    """In a real application you would cache this."""',
        'class A: pass',
        '"""In a real application you would cache this."""',
      )),
      [],
    );
  });

  test('reads a # comment below a docstring as a new comment', () => {
    assert.deepEqual(
      findings('settings.py', lines(
        'def load(path):',
        '    """Load the settings."""',
        '    # Parse the config file',
        '    config = parse_config_file(path)',
      )),
      ['restating-comment:3'],
    );
  });

  test('leaves version notes in a docstring alone', () => {
    assert.deepEqual(
      findings('client.py', lines(
        'class Client:',
        '    """An API client.',
        '',
        '    .. versionchanged:: 2.0',
        '',
        '        Added support for async transports.',
        '    """',
      )),
      [],
    );
  });

  test('does not read a header inside a code string as a docstring header', () => {
    assert.deepEqual(
      findings('gen.py', lines(
        'TEMPLATE = """',
        'class Foo:',
        '"""',
        'print("here")',
      )),
      ['debug-leftover:4'],
    );
  });

  test('does not follow a docstring across a gap in the diff', () => {
    assert.deepEqual(
      findings('users.py', [
        [1, 'def get_user(user_id):'],
        [2, '    """Load a user.'],
        [9, '    In a real application you would cache this.'],
      ]),
      [],
    );
  });
});

describe('Rust #[cfg(test)] items (#148)', () => {
  function debugLines(numberedLines) {
    const found = checkFile({ path: 'src/lib.rs', lines: numberedLines.map(([number, text]) => ({ number, text })) }, DEFAULT_RULES);
    return found.filter((finding) => finding.rule === 'debug-leftover').map((finding) => finding.line);
  }

  test('reads a cfg(test) module as test code and the code around it as code', () => {
    assert.deepEqual(debugLines(lines(
      'pub fn parse(input: &str) -> usize {',
      '    dbg!(input);',
      '    input.len()',
      '}',
      '',
      '#[cfg(test)]',
      'mod tests {',
      '    use super::*;',
      '',
      '    #[test]',
      '    fn parses() {',
      '        let size = parse("abc");',
      '        dbg!(size);',
      '        assert_eq!(size, 3);',
      '    }',
      '}',
      '',
      'pub fn after() {',
      '    dbg!(1);',
      '}',
    )), [2, 19]);
  });

  test('ends the item at its own closing brace, not at a brace in a string or char', () => {
    assert.deepEqual(debugLines(lines(
      '#[cfg(test)]',
      '#[allow(unused)]',
      'mod tests {',
      '    fn braces() {',
      '        let open = "{ not a block";',
      '        let close = \'}\';',
      '        dbg!(open, close); // }',
      '    }',
      '}',
      'fn real() { dbg!(2); }',
    )), [10]);
  });

  test('a cfg(test) item with no body covers only itself', () => {
    assert.deepEqual(debugLines(lines(
      '#[cfg(test)]',
      'mod tests;',
      'fn real() {',
      '    dbg!(3);',
      '}',
      '#[cfg(test)] fn helper() { dbg!(4); }',
      'fn other() { dbg!(5); }',
    )), [4, 7]);
  });

  test('stops at a gap in the added lines, where the item end is not known', () => {
    assert.deepEqual(debugLines([
      [5, '#[cfg(test)]'],
      [6, 'mod tests {'],
      [7, '    fn a() { dbg!(1); }'],
      [40, 'fn real() {'],
      [41, '    dbg!(2);'],
      [42, '}'],
    ]), [41]);
  });

  test('reads standalone #[test] and runner test functions as test code (#170)', () => {
    assert.deepEqual(debugLines(lines(
      '#[test]',
      'fn standalone_test() {',
      '    dbg!(1);',
      '}',
      '',
      '#[tokio::test]',
      'async fn async_test() {',
      '    dbg!(2);',
      '}',
      '',
      '#[tokio::test(flavor = "multi_thread")]',
      '#[ignore]',
      'async fn configured_test() {',
      '    dbg!(3);',
      '}',
      '',
      'pub fn prod() {',
      '    dbg!(4);',
      '}',
    )), [18]);
  });

  test('reads runner attributes with nested or multi-line arguments as test code (#172)', () => {
    assert.deepEqual(debugLines(lines(
      '#[sqlx::test(fixtures("users"))]',
      'async fn finds_user(pool: PgPool) {',
      '    dbg!(&pool);',
      '}',
      '#[tokio::test(',
      '    flavor = "multi_thread",',
      ')]',
      'async fn runs() {',
      '    dbg!(1);',
      '}',
      'fn real() { dbg!(2); }',
    )), [11]);
  });

  test('other cfg attributes and other languages are not test code', () => {
    assert.deepEqual(debugLines(lines('#[cfg(feature = "trace")]', 'fn trace() {', '    dbg!(1);', '}')), [3]);
    assert.deepEqual(debugLines(lines('#[test_helper]', 'fn helper() {', '    dbg!(1);', '}')), [3]);
    const js = checkFile({ path: 'a.js', lines: lines('// #[cfg(test)]', 'function a() {', '  console.debug(x);', '}').map(([number, text]) => ({ number, text })) }, DEFAULT_RULES);
    assert.ok(js.some((finding) => finding.rule === 'debug-leftover'));
  });
});

describe('Zig, Solidity, PowerShell and Julia comments (#195)', () => {
  test('flags placeholder-code in Zig and Solidity files', () => {
    assert.deepEqual(
      ruleIds('main.zig', lines('// ... existing code ...', '/// ... existing code ...', '//! ... existing code ...')),
      ['placeholder-code', 'placeholder-code', 'placeholder-code'],
    );
    assert.deepEqual(
      ruleIds('Cart.sol', lines('/// ... existing code ...', '/* ... existing code ... */')),
      ['placeholder-code', 'placeholder-code'],
    );
  });

  test('reads PowerShell <# ... #> blocks and code after them', () => {
    const psFindings = checkFile({
      path: 'Cart.ps1',
      lines: lines(
        '<#',
        '... existing code ...',
        '$apiKey = "YOUR_API_KEY"',
        '<# nested lookalike',
        '$ignored = "YOUR_API_KEY" #>',
        '$realKey = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(psFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 2], ['placeholder-value', 6]]);

    const afterClose = checkFile({
      path: 'module.psm1',
      lines: lines(
        '<#',
        '$apiKey = "YOUR_API_KEY" #> $x = 1',
        '<#',
        '$apiKey = "YOUR_API_KEY" #>$realKey = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(afterClose.map((f) => [f.rule, f.line]), [['placeholder-value', 4]]);
  });

  test('reads nested Julia #= ... =# blocks and code after them', () => {
    const jlFindings = checkFile({
      path: 'cart.jl',
      lines: lines(
        '#=',
        '#= nested note =#',
        '... existing code ...',
        '#=',
        'inner = "YOUR_API_KEY"',
        '=#',
        'outer_after_inner = "YOUR_API_KEY"',
        'api_key = "YOUR_API_KEY" =#',
        'real_key = "YOUR_API_KEY"',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(jlFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 3], ['placeholder-value', 9]]);

    const afterClose = checkFile({
      path: 'cart.jl',
      lines: lines(
        '#=',
        'api_key = "YOUR_API_KEY" =# x = 1',
        '#=',
        'api_key = "YOUR_API_KEY" =#real_key = "YOUR_API_KEY"',
        '#=',
        '=# # ... existing code ...',
        '#=',
        '... existing code ... =# x = 1',
        '#=',
        'note =# # ... existing code ...',
        '#=',
        'note =# # YOUR_API_KEY',
      ).map(([number, text]) => ({ number, text })),
    }, DEFAULT_RULES);
    assert.deepEqual(
      afterClose.map((f) => [f.rule, f.line]),
      [['placeholder-value', 4], ['placeholder-code', 6], ['placeholder-code', 8], ['placeholder-code', 10]],
    );
  });

  test('reads inline blocks with trailing comments, strings and diff context', () => {
    assert.deepEqual(ruleIds('cart.jl', lines('x = 1 #= note =# # ... existing code ...')), ['placeholder-code']);
    assert.deepEqual(ruleIds('cart.jl', lines('x = 1 #= ... existing code ... =# # note')), ['placeholder-code']);
    assert.deepEqual(ruleIds('Cart.ps1', lines('$x = 1 <# note #> # ... existing code ...')), ['placeholder-code']);
    assert.deepEqual(ruleIds('Cart.ps1', lines('<# note #> <# ... existing code ... #>')), ['placeholder-code']);
    assert.deepEqual(ruleIds('cart.jl', lines('#= api_key = "YOUR_API_KEY" =# x = 1')), []);
    assert.deepEqual(ruleIds('Cart.ps1', lines('<# $apiKey = "YOUR_API_KEY" #> $x = 1')), []);
    assert.deepEqual(ruleIds('cart.jl', lines('#= note =# # YOUR_API_KEY')), []);
    assert.deepEqual(ruleIds('cart.jl', lines('#= note =# real_key = "YOUR_API_KEY"')), ['placeholder-value']);
    assert.deepEqual(ruleIds('cart.jl', lines('s = """', '#= ... existing code ... =#', '""" # ... existing code ...')), ['placeholder-code']);

    const diffFindings = checkFile({
      path: 'cart.jl',
      sourceLines: [
        { number: 1, text: '#=' },
        { number: 2, text: '... existing code ...' },
        { number: 3, text: '=# ' },
        { number: 4, text: 'real_key = "YOUR_API_KEY"' },
      ],
      lines: [
        { number: 2, text: '... existing code ...' },
        { number: 4, text: 'real_key = "YOUR_API_KEY"' },
      ],
    }, DEFAULT_RULES);
    assert.deepEqual(diffFindings.map((f) => [f.rule, f.line]), [['placeholder-code', 2], ['placeholder-value', 4]]);
  });
});
