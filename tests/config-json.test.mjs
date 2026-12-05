// Unit tests for tools/workflow/config-json.mjs (plan revision 3 section 4.5; AC-2, D-02, D-03, D-04, D-06, R-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeUtf8, parseJson, escapePointerSegment, joinPointer } from '../tools/workflow/config-json.mjs';

// The parser may return null-prototype objects, so values are compared after a JSON round trip.
const plain = value => JSON.parse(JSON.stringify(value));
const BOM = [0xef, 0xbb, 0xbf];

test('D-03 decodeUtf8 accepts valid UTF-8 and strips exactly one leading BOM', () => {
  const text = '{"name":"café \u{1f600}"}';
  const plainText = decodeUtf8(Buffer.from(text, 'utf8'));
  assert.equal(plainText.ok, true);
  assert.equal(plainText.text, text);
  assert.equal(plainText.bom, false);
  const withBom = decodeUtf8(Buffer.concat([Buffer.from(BOM), Buffer.from('{}')]));
  assert.equal(withBom.ok, true);
  assert.equal(withBom.bom, true);
  assert.equal(withBom.text, '{}');
  const twice = decodeUtf8(Buffer.concat([Buffer.from(BOM), Buffer.from(BOM), Buffer.from('{}')]));
  assert.equal(twice.ok, true);
  assert.equal(twice.bom, true);
  assert.equal(twice.text, '\uFEFF{}', 'only one BOM is stripped');
  assert.equal(decodeUtf8(Buffer.alloc(0)).text, '');
});

test('D-02 decodeUtf8 rejects invalid UTF-8 with a byte offset', () => {
  for (const [name, bytes, offset] of [
    ['lone continuation byte', [0x7b, 0x80, 0x7d], 1],
    ['0xFF', [0xff], 0],
    ['truncated sequence', [0x61, 0x62, 0xe2, 0x82], 2],
    ['overlong encoding', [0xc0, 0xaf], 0],
    ['surrogate half', [0x61, 0xed, 0xa0, 0x80], 1]
  ]) {
    const result = decodeUtf8(Buffer.from(bytes));
    assert.equal(result.ok, false, name);
    assert.equal(result.error.byteOffset, offset, name);
  }
});

test('parseJson returns values, pointer positions and no errors for valid input', () => {
  const text = '{\n  "a": 1,\n  "b": [true, null, "x"],\n  "c": {"d": -2.5e1}\n}';
  const result = parseJson(text);
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(plain(result.value), { a: 1, b: [true, null, 'x'], c: { d: -25 } });
  assert.ok(result.positions instanceof Map);
  for (const pointer of ['/a', '/b', '/b/0', '/b/2', '/c', '/c/d']) assert.ok(result.positions.has(pointer), pointer);
  assert.equal(result.positions.get('/a').value, text.indexOf('1,'));
  assert.equal(result.positions.get('/b/2').value, text.indexOf('"x"'));
  assert.equal(result.positions.get('/c/d').value, text.indexOf('-2.5e1'));
});

test('R-05 numbers are read as JavaScript numbers, so 1.0 and 1 are the same integer', () => {
  assert.equal(plain(parseJson('{"v":1.0}').value).v, 1);
  assert.equal(Number.isInteger(parseJson('{"v":1.0}').value.v), true);
  assert.equal(parseJson('{"v":1e0}').value.v, 1);
  assert.equal(parseJson('{"v":-0}').ok, true);
  assert.equal(Number.isInteger(parseJson('{"v":1.5}').value.v), false);
});

test('AC-2 CRLF, tabs and all RFC 8259 whitespace are ordinary separators', () => {
  const result = parseJson('{\r\n\t"a" :\r\n 1 ,\r\n"b":\t[ ]\r\n}\r\n');
  assert.equal(result.ok, true);
  assert.deepEqual(plain(result.value), { a: 1, b: [] });
});

test('AC-2 string escapes decode to the expected characters', () => {
  const result = parseJson('{"s":"a\\n\\t\\"\\\\\\/\\u0041\\u00e9\\ud83d\\ude00"}');
  assert.equal(result.ok, true);
  assert.equal(plain(result.value).s, 'a\n\t"\\/Aé\u{1f600}');
});

test('D-t __proto__ and constructor keys are ordinary data and never touch prototypes', () => {
  const result = parseJson('{"__proto__":{"polluted":true},"constructor":1,"nested":{"__proto__":2}}');
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.value).sort(), ['__proto__', 'constructor', 'nested']);
  assert.equal(Object.hasOwn(result.value, '__proto__'), true);
  assert.equal(result.value.constructor, 1);
  assert.equal(Object.hasOwn(result.value.nested, '__proto__'), true);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
  assert.ok(result.positions.has('/__proto__/polluted'));
});

test('D-02 syntax errors carry code parse.syntax, a pointer, line and column (1-based)', () => {
  const cases = [
    ['NaN literal', '{"a":NaN}', 1, 6],
    ['comment after a value', '{"a":1 // note\n}', 1, 8],
    ['block comment', '{\n"a": /* x */ 1}', 2, 6],
    ['unexpected character on line two', '{\n"a": @}', 2, 6],
    ['CRLF counts as one line break', '{\r\n"a": @}', 2, 6],
    ['single-quoted string', "{'a':1}", 1, 2],
    ['unquoted key', '{a:1}', 1, 2],
    ['missing colon', '{"a" 1}', 1, 6],
    ['raw newline inside a string', '{"a":"x\ny"}', 1, 8]
  ];
  for (const [name, text, line, column] of cases) {
    const result = parseJson(text);
    assert.equal(result.ok, false, name);
    assert.equal(result.value, null, name);
    assert.ok(result.errors.length >= 1, name);
    const [error] = result.errors;
    assert.equal(error.code, 'parse.syntax', name);
    assert.equal(error.line, line, name + ' line');
    assert.equal(error.column, column, name + ' column');
    assert.equal(typeof error.pointer, 'string', name);
    for (const field of ['problem', 'expected', 'fix']) assert.equal(typeof error[field], 'string', name + ' ' + field);
    assert.match(error.problem, new RegExp(`line ${line}, column ${column}`), name);
  }
});

test('D-02 comments get a fix pointing at $comment', () => {
  for (const text of ['{"a":1} // trailing', '{/* c */"a":1}', '// first\n{"a":1}']) {
    const result = parseJson(text);
    assert.equal(result.ok, false, text);
    assert.match(result.errors[0].fix, /\$comment/, text);
  }
});

test('D-02 trailing commas, empty input, trailing content and bad numbers are rejected', () => {
  for (const text of ['{"a":1,}', '[1,2,]', '', '   \n', '{"a":1} extra', '{"a":01}', '{"a":1.}', '{"a":+1}', '{"a":.5}', '{"a":Infinity}',
    '{"a":tru}', '{"a":"\\x"}', '{"a":"\\u12"}', '{"a":1e}', '[', '{"a":', '{"a":1', '"unterminated', '{"a":1}}', '\uFEFF{"a":1}']) {
    const result = parseJson(text);
    assert.equal(result.ok, false, JSON.stringify(text));
    assert.equal(result.value, null, JSON.stringify(text));
    assert.equal(result.errors[0].code, 'parse.syntax', JSON.stringify(text));
  }
});

test('D-02 an empty or whitespace-only file reports line 1, column 1 or the end of the whitespace', () => {
  const result = parseJson('');
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].line, 1);
  assert.equal(result.errors[0].column, 1);
  for (const [text, line, column, offset] of [['  ', 1, 3, 2], ['\n\n  \t', 3, 4, 5], ['\r\n', 2, 1, 2]]) {
    const blank = parseJson(text);
    assert.equal(blank.ok, false, JSON.stringify(text));
    assert.equal(blank.errors[0].code, 'parse.syntax');
    assert.deepEqual([blank.errors[0].line, blank.errors[0].column, blank.errors[0].offset], [line, column, offset], 'positions the end of the whitespace for ' + JSON.stringify(text));
  }
});

test('D-02 a second BOM left in the text is a syntax error, not silently skipped', () => {
  const decoded = decodeUtf8(Buffer.concat([Buffer.from(BOM), Buffer.from(BOM), Buffer.from('{}')]));
  const result = parseJson(decoded.text);
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'parse.syntax');
  assert.equal(result.errors[0].line, 1);
  assert.equal(result.errors[0].column, 1);
});

test('AC-2 pathologically deep nesting is a parse error and never a thrown RangeError', () => {
  const text = '['.repeat(100000) + ']'.repeat(100000);
  let result;
  assert.doesNotThrow(() => { result = parseJson(text); });
  assert.equal(result.ok, false);
  assert.equal(result.errors[0].code, 'parse.syntax');
});

test('D-04 duplicate keys are reported at every depth with the key and its pointer', () => {
  const cases = [
    ['top level', '{"a":1,"a":2}', '/a', 'a'],
    ['nested', '{"o":{"x":1,"x":2}}', '/o/x', 'x'],
    ['inside an array element', '{"l":[{"k":1,"k":2}]}', '/l/0/k', 'k'],
    ['command ids', '{"commands":{"build":{"argv":["a"]},"build":{"argv":["b"]}}}', '/commands/build', 'build'],
    ['escaped key', '{"a/b":1,"a/b":2}', '/a~1b', 'a/b']
  ];
  for (const [name, text, pointer, key] of cases) {
    const result = parseJson(text);
    assert.equal(result.ok, false, name);
    const duplicate = result.errors.find(error => error.code === 'parse.duplicate-key');
    assert.ok(duplicate, name);
    assert.equal(duplicate.pointer, pointer, name);
    assert.ok(duplicate.problem.includes(key), name);
    assert.equal(duplicate.line, 1, name);
    assert.ok(duplicate.column > 1, name);
  }
});

test('D-04 JSON.parse would keep the last duplicate, so the scanner must not', () => {
  const text = '{"schema_version":1,"schema_version":2}';
  assert.equal(JSON.parse(text).schema_version, 2);
  assert.equal(parseJson(text).ok, false);
});

test('D-06 pointer segments are escaped as ~0 and ~1 and joined with /', () => {
  assert.equal(escapePointerSegment('a/b'), 'a~1b');
  assert.equal(escapePointerSegment('a~b'), 'a~0b');
  assert.equal(escapePointerSegment('~/'), '~0~1');
  assert.equal(escapePointerSegment('plain'), 'plain');
  assert.equal(escapePointerSegment('~1'), '~01', 'escaping is applied once, ~ first');
  assert.equal(joinPointer(['a', 'b/c', 'd~e', '0']), '/a/b~1c/d~0e/0');
  assert.equal(joinPointer(['x']), '/x');
});

test('D-06 positions use escaped pointers and zero-based array indexes', () => {
  const result = parseJson('{"a/b":{"c~d":[10,20]}}');
  assert.equal(result.ok, true);
  assert.ok(result.positions.has('/a~1b/c~0d/0'));
  assert.ok(result.positions.has('/a~1b/c~0d/1'));
  assert.ok(!result.positions.has('/a~1b/c~0d/2'));
});
