/* Shared syntax highlighter for both PyStep workbenches. */
(() => {
  'use strict';

  const set = text => new Set(text.split(/\s+/).filter(Boolean));
  const WORDS = {
    python: {
      keywords: set('def class return if else elif for while in not and or is None True False import from as try except finally raise with pass break continue lambda yield global nonlocal assert del async await match case'),
      constants: set('None True False'),
      types: set('int float complex str bool list dict set tuple bytes bytearray object type'),
      builtins: set('print len range enumerate zip map filter sum min max sorted reversed abs round open input isinstance issubclass any all super iter next repr format chr ord hex oct bin divmod pow id hash vars dir getattr setattr hasattr delattr callable staticmethod classmethod property')
    },
    javascript: {
      keywords: set('async await function return const let var if else for while do break continue switch case default class new this throw try catch finally typeof instanceof in of import from export true false null undefined delete void yield static get set extends super'),
      constants: set('true false null undefined NaN Infinity'),
      types: set('Number String Boolean Array Object Promise Map Set RegExp Date Error JSON Math BigInt Symbol'),
      builtins: set('console log parseInt parseFloat require module exports setTimeout setInterval clearTimeout clearInterval fetch')
    },
    typescript: {
      keywords: set('async await function return const let var if else for while do break continue switch case default class new this throw try catch finally typeof instanceof in of import from export true false null undefined delete void yield static get set extends super interface type enum implements public private protected readonly abstract declare namespace module keyof infer is as satisfies override'),
      constants: set('true false null undefined NaN Infinity'),
      types: set('Number String Boolean Array Object Promise Map Set RegExp Date Error JSON Math BigInt Symbol number string boolean any unknown never void object symbol bigint'),
      builtins: set('console log parseInt parseFloat require module exports setTimeout setInterval clearTimeout clearInterval fetch')
    },
    go: {
      keywords: set('package import func return if else for range switch case default break continue fallthrough defer go select chan map struct interface type var const true false nil'),
      constants: set('true false nil iota'),
      types: set('bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any comparable'),
      builtins: set('append cap close complex copy delete imag len make new panic print println real recover')
    },
    c: {
      keywords: set('auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while _Bool _Complex _Imaginary'),
      constants: set('NULL true false'),
      types: set('size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE'),
      builtins: set('printf scanf fprintf sprintf snprintf puts fgets malloc calloc realloc free strlen strcpy strncpy strcmp strncmp memcpy memset atoi atof exit')
    },
    sql: {
      keywords: set('SELECT FROM WHERE AND OR NOT AS JOIN LEFT RIGHT INNER OUTER ON GROUP BY HAVING ORDER ASC DESC LIMIT OFFSET DISTINCT WITH UNION ALL CASE WHEN THEN ELSE END IS NULL IN LIKE BETWEEN EXISTS OVER PARTITION CREATE TABLE INSERT INTO VALUES UPDATE SET DELETE DROP ALTER PRIMARY KEY FOREIGN REFERENCES'),
      constants: set('NULL TRUE FALSE'),
      types: set('INT INTEGER TEXT REAL BLOB NUMERIC VARCHAR CHAR DATE DATETIME BOOLEAN'),
      builtins: set('COUNT SUM AVG MIN MAX COALESCE ROUND CAST LENGTH SUBSTR STRFTIME IFNULL UPPER LOWER TRIM ABS')
    }
  };

  const PATTERNS = {
    python: /(?<comment>#[^\n]*)|(?<string>"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<decorator>@[A-Za-z_]\w*)|(?<number>\b(?:0[xX][0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<identifier>[A-Za-z_]\w*)|(?<operator>==|!=|<=|>=|\*\*|\/\/|:=|->|[-+*/%=<>!&|^~?@]+)|(?<punctuation>[()[\]{},.;:])/g,
    javascript: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<number>\b(?:0[xX][0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<identifier>#[A-Za-z_]\w*|[$A-Za-z_][\w$]*)|(?<operator>===|!==|==|!=|<=|>=|=>|\+\+|--|\*\*|&&|\|\||\?\?|[-+*/%=<>!&|^~?:]+)|(?<punctuation>[()[\]{},.;])/g,
    typescript: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<number>\b(?:0[xX][0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<identifier>#[A-Za-z_]\w*|[$A-Za-z_][\w$]*)|(?<operator>===|!==|==|!=|<=|>=|=>|\+\+|--|\*\*|&&|\|\||\?\?|[-+*/%=<>!&|^~?:]+)|(?<punctuation>[()[\]{},.;])/g,
    go: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>`[^`]*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<number>\b(?:0[xX][0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<identifier>[A-Za-z_]\w*)|(?<operator>:=|==|!=|<=|>=|<-|\+\+|--|&&|\|\||[-+*/%=<>!&|^~:]+)|(?<punctuation>[()[\]{},.;])/g,
    c: /(?<preprocessor>^[ \t]*#[A-Za-z_]\w*)|(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<number>\b(?:0[xX][0-9A-Fa-f]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)|(?<identifier>[A-Za-z_]\w*)|(?<operator>\+\+|--|->|<<=|>>=|<<|>>|==|!=|<=|>=|&&|\|\||[-+*/%=<>!&|^~?:]+)|(?<punctuation>[()[\]{},.;])/gm,
    sql: /(?<comment>--[^\n]*|\/\*[\s\S]*?\*\/)|(?<string>'(?:''|[^'])*'|"(?:[^"]|"")*")|(?<number>\b\d+(?:\.\d+)?\b)|(?<identifier>[A-Za-z_]\w*)|(?<operator><>|!=|<=|>=|\|\||[-+*/%=<>!]+)|(?<punctuation>[()[\]{},.;])/gi
  };

  const CLASSES = [null, 'syntax-comment', 'syntax-string', 'syntax-number', 'syntax-keyword',
    'syntax-constant', 'syntax-function', 'syntax-class', 'syntax-variable',
    'syntax-operator', 'syntax-punctuation', 'syntax-decorator', 'syntax-self',
    'syntax-preprocessor'];
  const TYPE_ID = {};
  CLASSES.forEach((name, index) => { if (name) TYPE_ID[name.slice(7)] = index; });

  const SELF_WORDS = new Set(['self', 'cls', 'this', 'super']);
  const CLASS_WORDS = new Set(['class', 'struct', 'interface', 'enum', 'trait', 'type', 'union', 'record']);
  const DEF_WORDS = new Set(['def', 'function', 'func', 'fn']);
  const UPPER_CLASS = new Set(['python', 'javascript', 'typescript']);

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function nextNonSpace(text, index) {
    while (index < text.length && /\s/.test(text[index])) index++;
    return text[index] || '';
  }

  function classify(word, language, lastWord, nextChar) {
    const words = WORDS[language] || WORDS.python;
    const key = language === 'sql' ? word.toUpperCase() : word;
    if (words.constants.has(key)) return 'constant';
    if (SELF_WORDS.has(word)) return 'self';
    if (words.keywords.has(key)) return 'keyword';
    if (CLASS_WORDS.has(lastWord)) return 'class';
    if (DEF_WORDS.has(lastWord)) return 'function';
    if (words.types.has(key)) return 'class';
    if (words.builtins.has(key)) return 'function';
    if (nextChar === '(') return 'function';
    if (UPPER_CLASS.has(language)) {
      if (word.length > 1 && /^[A-Z][A-Z0-9_]*$/.test(word)) return 'constant';
      if (/^[A-Z]/.test(word)) return 'class';
    }
    return 'variable';
  }

  function tokenize(text, language) {
    const pattern = PATTERNS[language] || PATTERNS.python;
    const types = new Uint8Array(text.length);
    let lastWord = '';
    for (const match of text.matchAll(pattern)) {
      const groups = match.groups || {};
      let type = null;
      if (groups.comment) type = 'comment';
      else if (groups.string) type = 'string';
      else if (groups.preprocessor) type = 'preprocessor';
      else if (groups.decorator) type = 'decorator';
      else if (groups.number) type = 'number';
      else if (groups.identifier) {
        const word = match[0];
        type = classify(word, language, lastWord, nextNonSpace(text, match.index + word.length));
        lastWord = word;
      } else if (groups.operator) type = 'operator';
      else if (groups.punctuation) type = 'punctuation';
      if (!type) continue;
      types.fill(TYPE_ID[type], match.index, match.index + match[0].length);
    }
    return types;
  }

  function render(source, types, from, to) {
    let html = '', index = from;
    while (index < to) {
      const id = types[index];
      let end = index + 1;
      while (end < to && types[end] === id) end++;
      const chunk = esc(source.slice(index, end));
      html += id ? `<span class="${CLASSES[id]}">${chunk}</span>` : chunk;
      index = end;
    }
    return html;
  }

  function highlightLines(text, language) {
    const source = String(text ?? '');
    const types = tokenize(source, language);
    const lines = [];
    let start = 0;
    for (let index = 0; index <= source.length; index++) {
      if (index === source.length || source[index] === '\n') {
        lines.push(render(source, types, start, index));
        start = index + 1;
      }
    }
    return lines.length ? lines : [''];
  }

  function highlight(text, language) {
    return highlightLines(text, language).join('\n');
  }

  function words(language) {
    const config = WORDS[language] || WORDS.python;
    return { keywordSet: config.keywords, builtinSet: config.builtins };
  }

  window.PyStepSyntax = Object.freeze({ highlight, highlightLines, words });
})();
