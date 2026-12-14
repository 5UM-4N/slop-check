// Finds the comment part of a line, optionally carrying multiline string state.
// A marker counts only outside quotes and at the line start or after whitespace,
// so "https://x.io" and color: "#fff" are not comments.

const MARKERS = { slash: '//', hash: '#', dash: '--' };

// A line inside a /* ... */ block starts with `*` and then a space, another `*`, the `/`
// that closes it, or nothing. A `*` glued to a name or a paren is code: a pointer write
// such as `*out = 0` (#34).
export const BLOCK_LINE_STAR = /^\*(?:[\s*/]|$)/;
const SHELL_EXTENSIONS = new Set(['sh', 'bash', 'zsh']);
const HEREDOC_EXTENSIONS = new Set(['rb', ...SHELL_EXTENSIONS]);
// Ruby heredocs take no space after `<<`, since `a << b` is a shift. Shell allows one,
// and a backslash before the word, as in `cat << EOF` and `cat <<\EOF`.
const RUBY_HEREDOC = /^<<([-~]?)(?:'(\w+)'|"(\w+)"|([A-Za-z_]\w*))/;
const SHELL_HEREDOC = /^<<(-?)[ \t]*(?:'(\w+)'|"(\w+)"|\\?([A-Za-z_]\w*))/;
const BACKTICK_EXTENSIONS = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'go']);

export function tracksMultilineStrings(extension) {
  return extension === 'py' || BACKTICK_EXTENSIONS.has(extension) || HEREDOC_EXTENSIONS.has(extension);
}

const QUOTES = ['"', "'", '`'];
const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'typeof',
  'void',
  'delete',
  'yield',
  'await',
  'instanceof',
  'in',
  'of',
]);

function cleanBlockComment(text) {
  return text.replace(/^\/\*+/, '').replace(/^\*+/, '').replace(/\*\/\s*$/, '').trim();
}

function isRegexStart(text, index) {
  let previous = index - 1;

  while (previous >= 0 && /\s/.test(text[previous])) {
    previous -= 1;
  }

  if (previous < 0) {
    return true;
  }

  const previousTwo = text.slice(
    Math.max(0, previous - 1),
    previous + 1
  );

  if (['&&', '||', '=>'].includes(previousTwo)) {
    return true;
  }

  if (['=', '(', ',', ':', '[', '!', '?', ';', '{'].includes(text[previous])) {
    return true;
  }

  const previousWord = text
    .slice(0, previous + 1)
    .match(/[A-Za-z_$][\w$]*$/)?.[0];

  if (!REGEX_PREFIX_KEYWORDS.has(previousWord)) {
    return false;
  }

  const beforeWord = previous - previousWord.length;

  return beforeWord < 0 || !/[\w$.]/.test(text[beforeWord]);
}

function skipRegexLiteral(text, start) {
  let inCharacterClass = false;

  for (let i = start + 1; i < text.length; i += 1) {
    const char = text[i];

    if (char === '\\') {
      i += 1;
      continue;
    }

    if (char === '[') {
      inCharacterClass = true;
      continue;
    }

    if (char === ']') {
      inCharacterClass = false;
      continue;
    }

    if (char === '/' && !inCharacterClass) {
      return i;
    }
  }

  return -1;
}

// A Rust lifetime such as 'a or 'static has no closing quote, so it is not
// the start of a character literal. A character literal such as 'a' or '/'
// does close, and still hides any marker inside it.
function isRustLifetime(text, index) {
  const match = /^'[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(index));
  return match !== null && text[index + match[0].length] !== "'";
}

// A `<<` that shifts bits instead of opening a heredoc: `a<<b` in Ruby, and anything
// inside `((...))` arithmetic in shell, such as `$((1<<n))`.
function isShift(text, index, extension) {
  if (extension === 'rb') {
    return /[\w)\]}]/.test(text[index - 1] || '');
  }
  const before = text.slice(0, index);
  return before.lastIndexOf('((') > before.lastIndexOf('))');
}

function findInlineMarker(text, marker, extension, state, code) {
  let quote = state?.quote ?? null;
  // Each open ${...} expression has its own brace depth; a nested template
  // can start another expression before the outer one ends.
  const interpolation = state?.interpolation;
  let continuedQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quote) {
      // A backslash is plain text in a Go raw string and in shell single quotes.
      const literal = (extension === 'go' && quote === '`') || (quote === "'" && SHELL_EXTENSIONS.has(extension));
      if (char === '\\' && !literal) {
        continuedQuote = i === text.length - 1;
        i += 1;
      } else if (text.startsWith(quote, i)) {
        i += quote.length - 1;
        quote = null;
      } else if (interpolation && quote === '`' && BACKTICK_EXTENSIONS.has(extension) && extension !== 'go' && text.startsWith('${', i)) {
        interpolation.push(1);
        i += 1;
        quote = null;
      }
      continue;
    }

    if (interpolation?.length) {
      const last = interpolation.length - 1;
      if (char === '{') {
        interpolation[last] += 1;
      } else if (char === '}') {
        interpolation[last] -= 1;
        if (interpolation[last] === 0) {
          interpolation.pop();
          quote = '`';
        }
      }
    }

    if (state && HEREDOC_EXTENSIONS.has(extension)) {
      if (char === '\\') {
        i += 1;
        continue;
      }
      if (text.startsWith('<<', i) && text[i - 1] !== '<' && text[i + 2] !== '<' && !isShift(text, i, extension)) {
        const match = (extension === 'rb' ? RUBY_HEREDOC : SHELL_HEREDOC).exec(text.slice(i));
        if (match) {
          state.heredocs.push({ word: match[2] || match[3] || match[4], indent: match[1] });
          i += match[0].length - 1;
          continue;
        }
      }
    }

    if (QUOTES.includes(char)) {
      code?.push('""');
      if (char === "'" && extension === 'rs' && isRustLifetime(text, i)) {
        continue;
      }
      const triple = char.repeat(3);
      if (state && extension === 'py' && char !== '`' && text.startsWith(triple, i)) {
        quote = triple;
        i += 2;
      } else {
        quote = char;
      }
      continue;
    }

    const startsHere = text.startsWith(marker, i);
    const afterSpace = i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t';

    // In shell, # inside a word (including $#) is not a comment marker.
    const shellWord = HEREDOC_EXTENSIONS.has(extension) && extension !== 'rb'
      && !afterSpace && !/[;|&()<>]/.test(text[i - 1]);
    // A comment the rules do not read can still contain a delimiter we must ignore.
    if (startsHere && !shellWord && (afterSpace || state)) {
      if (state) {
        state.quote = null;
      }
      return afterSpace ? i : -1;
    }

    if (state && marker === '//' && text.startsWith('/*', i)) {
      code?.push(' ');
      const end = text.indexOf('*/', i + 2);
      if (end === -1) {
        state.inBlock = true;
        break;
      }
      i = end + 1;
      continue;
    }

    if (marker === '//' && extension !== 'go' && char === '/' && isRegexStart(text, i)) {
      const regexEnd = skipRegexLiteral(text, i);

      if (regexEnd !== -1) {
        code?.push('""');
        i = regexEnd;
        continue;
      }
    }
    code?.push(char);
  }

  if (state) {
    // Ruby quotes stay on one line: a quote in a regex such as /["']/ would otherwise
    // hide every comment below it. Shell strings have no such literal, so they carry.
    const multiline = (quote && SHELL_EXTENSIONS.has(extension))
      || (quote === '`' && BACKTICK_EXTENSIONS.has(extension)) || quote?.length === 3;
    state.quote = multiline || (code && continuedQuote) ? quote : null;
  }
  return -1;
}

export function getComment(text, style, extension = '', state = null) {
  const trimmed = text.trimStart();

  if (style === 'slash' && !state?.quote) {
    const endTrimmed = trimmed.trimEnd();
    if (endTrimmed.startsWith('{/*') && endTrimmed.endsWith('*/}')) {
      return cleanBlockComment(endTrimmed.slice(1, -1).trim());
    }
    if (trimmed.startsWith('/*') || BLOCK_LINE_STAR.test(trimmed)) {
      return cleanBlockComment(trimmed);
    }
  }
  if (style === 'hash' && !state?.quote && trimmed.startsWith('#!')) {
    return null;
  }

  const marker = MARKERS[style];
  const index = findInlineMarker(trimmed, marker, extension, state);
  if (index === -1) {
    return null;
  }
  return trimmed.slice(index + marker.length).replace(/^[/#-]+/, '').trim();
}

// Unlike comment text, code can resume on the same line after a block comment.
export function readJavaScriptCode(lines, extension) {
  let state;
  return lines.map(({ number, text }, index) => {
    if (number !== lines[index - 1]?.number + 1) {
      state = { quote: null, interpolation: [], inBlock: false };
    }
    if (state.inBlock) {
      const end = text.indexOf('*/');
      if (end === -1) {
        return '';
      }
      text = text.slice(end + 2);
      state.inBlock = false;
    }
    const code = state.quote ? ['""'] : [];
    findInlineMarker(text, '//', extension, state, code);
    return code.join('');
  });
}
