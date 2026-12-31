/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/** @import { A2UICatalog, A2UISurface } from "moz-src:///browser/components/aiwindow/models/aitab/AITabValidation.sys.mjs" */

/**
 * A2UI Express for AITab: a compact text form of a surface that a model writes
 * with fewer tokens than the surface JSON. One statement per line assigns a
 * component to a variable (`hdr = Header(title="Trip")`) or a value to a data
 * model path (`$/rows = [...]`). Arguments are positional in the property
 * order of the catalog, or given by keyword.
 *
 * This module compiles Express to the surface JSON the validator and the
 * renderer already take, writes a surface back as Express, and describes the
 * catalog as Express signatures for the prompt. It has no dependencies.
 *
 * Format: https://a2ui.org/specification/proposals/express/a2ui_express/
 * AITab has no functions, events or checks, so those parts are not supported.
 */

const SENTINEL_OPEN = "<a2ui>";
const SENTINEL_CLOSE = "</a2ui>";

// The patterns of the tokenizer. IDENTIFIER, NUMBER and DATA_PATH have the
// sticky flag ("y"), so they match only at the position that `lastIndex` is
// set to.

// A variable, component, keyword or map key name: a letter or "_", then
// letters, marks, digits and "_". Every script counts (\p{L}, \p{M},
// \p{N}), so `café_2`, `料金` and `कीमत` are names.
//   hdr   Header   image_position   _
const IDENTIFIER = /[\p{L}_][\p{L}\p{M}\p{N}_]*/uy;

// The same pattern for a whole string: can this id or key be written bare?
const WHOLE_IDENTIFIER = /^[\p{L}_][\p{L}\p{M}\p{N}_]*$/u;

// A number as JSON writes it, plus the forms a model also writes: a leading
// "+", and a missing digit before or after the point.
//   [+-]?                      optional sign
//   (?:\d+(?:\.\d*)?|\.\d+)    12   12.5   12.   .5
//   (?:[eE][+-]?\d+)?          optional exponent: e3   E-2
const NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;

// A data model path: "$" and all that follows, up to white space or a
// character that has a meaning in the grammar.
//   $/rows   $/hotels/2/name   $   (the root)
const DATA_PATH = /\$[^\s,()[\]{}=:"']*/y;

// The rest of a name directly after a number: the "g" of the map key `5g`,
// the "_60" of `0_60`.
const NAME_AFTER_NUMBER = /[\p{L}\p{M}\p{N}_]+/uy;

// A quote, optional white space and ":" directly after a bare map key: the
// stray quote in `{title: "A", body": "B"}` (see tokenize).
const STRAY_QUOTE_AFTER_KEY = /^"\s*:/;

// The four hex digits of a `\u00e9` escape in a string.
const UNICODE_ESCAPE_DIGITS = /^[0-9a-fA-F]{4}$/;

// A list index in a data path such as `$/rows/12/name`: 0, or a number of
// at most 4 digits that does not start with 0. A list takes no other
// segment, so a path cannot make a list of millions of empty elements.
const LIST_INDEX = /^(0|[1-9]\d{0,3})$/;

// A character that cannot be in a name, and the first character that a name
// can start with (see toIdentifier).
const NOT_NAME_CHARACTER = /[^\p{L}\p{M}\p{N}_]/gu;
const NAME_START = /^[\p{L}_]/u;

// The patterns that find the Express block in a reply (see extract).

// The opening tag `<a2ui>` and the closing tag `</a2ui>`, in any letter case.
// A model puts white space or a line break inside a tag now and then
// ("<\na2ui>"), so white space can be before and after the name and the "/".
// OPEN_TAG has the "g" flag to find each opening tag of a reply.
const OPEN_TAG = /<\s*a2ui\s*>/gi;
const CLOSE_TAG = /<\s*\/\s*a2ui\s*>/i;

// A closing tag of any name at the end of the text: `</a2ui>` with a typing
// error, such as `</aui>` or `</a2-ui>`.
const WRONG_CLOSING_TAG = /<\/[\w-]*>\s*$/;

// A line that assigns the root component: `root = Page(...)`. With the "m"
// flag, "^" matches at the start of each line. `[^\S\n]` is white space
// without the line break, so a run of empty lines is read one time only.
const ROOT_STATEMENT = /^[^\S\n]*root\s*=/m;

// Text that starts with "{", with or without a code fence line before it
// ("```json"). That is a JSON reply, also when a string in it has "root =".
const STARTS_AS_JSON = /^\s*(```\w*\s*)?\{/;

// A code fence line: "```", "```text". Each such line is removed.
const CODE_FENCE_LINE = /^[^\S\n]*```.*$/gm;

// A description that ends with ".", "!" or "?", so that the text after it
// needs no "." added (see propertyNote).
const ENDS_SENTENCE = /[.!?]$/;

const PUNCTUATION = "=()[]{},:";
const RESERVED_WORDS = new Set(["true", "false", "null", "_"]);
// The one key that `map[key] = value` cannot set on a plain object.
const UNSAFE_KEY = "__proto__";
// How deep lists, maps and calls can nest in one statement, and how long a
// chain of variables that refer to each other can be.
const MAX_NESTING = 32;
// How many values one page can hold. A variable is written out at each place
// that uses it, so a few short lines can ask for millions of values.
const MAX_VALUES = 200000;
// The escape sequences of a string, as in JSON, plus the single quote.
const ESCAPES = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  "\\": "\\",
  '"': '"',
  "'": "'",
  "/": "/",
};

const TEMPLATE_HELPER = "_template";
// A statement the compiler accepts and ignores: AITab has one surface.
const SURFACE_STATEMENT = "surface";
const ROOT_ID = "root";

// How the prompt names the catalog's shared building blocks. Every other
// `$defs` entry is a map type and is listed under its own name.
const BUILTIN_TYPES = {
  ComponentId: "id",
  DataBinding: "$/path",
  DynamicString: "string or $/path",
  DynamicArray: "[...] or $/path",
  ChildList: "[id, ...]",
};

/**
 * @typedef {object} ExpressError
 * @property {number} line - 1-based line of the Express text.
 * @property {string} message - What the compiler found, in plain words.
 */

/** A syntax error in one statement, with the line it is on. */
class ExpressSyntaxError extends Error {
  constructor(message, line) {
    super(message);
    this.line = line;
  }
}

/** The text asks for more values than MAX_VALUES. No surface is built. */
class ExpressLimitError extends Error {}

/**
 * Split Express text into tokens. Stops at the first lexical error (an
 * unterminated string), which is reported with the tokens before it.
 *
 * @param {string} text
 * @returns {{tokens: object[], error: ExpressError|null}}
 */
function tokenize(text) {
  const tokens = [];
  let line = 1;
  let lineStart = 0;
  let i = 0;
  const push = (type, value, start) =>
    tokens.push({ type, value, line, column: start - lineStart });
  while (i < text.length) {
    const ch = text[i];
    if (ch == "\n") {
      line++;
      lineStart = ++i;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch == "#" || text.startsWith("//", i)) {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
      continue;
    }
    const raw = ch == "r" && (text[i + 1] == '"' || text[i + 1] == "'");
    if (raw || ch == '"' || ch == "'") {
      const start = i;
      const startLine = line;
      const read = readString(text, raw ? i + 1 : i, raw);
      if (!read) {
        return {
          tokens,
          error: {
            line: startLine,
            message: "the string has no closing quote",
          },
        };
      }
      push("string", read.value, start);
      for (let j = start; j < read.end; j++) {
        if (text[j] == "\n") {
          line++;
          lineStart = j + 1;
        }
      }
      i = read.end;
      continue;
    }
    if (ch == "$") {
      DATA_PATH.lastIndex = i;
      const [path] = DATA_PATH.exec(text);
      push("path", path, i);
      i += path.length;
      continue;
    }
    NUMBER.lastIndex = i;
    const number = NUMBER.exec(text);
    if (number) {
      // A column key can start with a digit (`{5g: "yes"}`). A number with
      // name characters directly after it is such a name.
      NAME_AFTER_NUMBER.lastIndex = i + number[0].length;
      const rest = NAME_AFTER_NUMBER.exec(text);
      if (rest) {
        push("identifier", number[0] + rest[0], i);
        i += number[0].length + rest[0].length;
      } else {
        push("number", Number(number[0]), i);
        i += number[0].length;
      }
      continue;
    }
    IDENTIFIER.lastIndex = i;
    const identifier = IDENTIFIER.exec(text);
    if (identifier) {
      push("identifier", identifier[0], i);
      i += identifier[0].length;
      // See STRAY_QUOTE_AFTER_KEY: the quote is left out.
      if (STRAY_QUOTE_AFTER_KEY.test(text.slice(i, i + 8))) {
        i++;
      }
      continue;
    }
    // Anything else is one punctuation token; the parser rejects the ones
    // the grammar has no use for.
    push(PUNCTUATION.includes(ch) ? ch : "unknown", ch, i);
    i++;
  }
  return { tokens, error: null };
}

/**
 * Read a string literal that starts at `text[start]`, which is its opening
 * quote. A quote is `"` or `'`, one time or three times.
 *
 * @param {string} text
 * @param {number} start
 * @param {boolean} raw - No escape sequence is processed.
 * @returns {{value: string, end: number}|null} Null when the string does not
 *   close.
 */
function readString(text, start, raw) {
  const quote = text[start];
  const close = text.startsWith(quote.repeat(3), start)
    ? quote.repeat(3)
    : quote;
  let i = start + close.length;
  let value = "";
  while (i < text.length) {
    const ch = text[i];
    if (ch == "\\" && !raw && i + 1 < text.length) {
      const next = text[i + 1];
      const hex = next == "u" ? text.slice(i + 2, i + 6) : "";
      if (UNICODE_ESCAPE_DIGITS.test(hex)) {
        value += String.fromCharCode(parseInt(hex, 16));
        i += 6;
      } else {
        // A backslash that starts no escape sequence is content, as in
        // `C:\Users` or `50\%`.
        value += ESCAPES[next] ?? `\\${next}`;
        i += 2;
      }
      continue;
    }
    if (text.startsWith(close, i)) {
      return { value, end: i + close.length };
    }
    value += ch;
    i++;
  }
  return null;
}

/**
 * Recursive-descent parser for Express statements. A statement ends where the
 * next one starts. Only the bracket repair and the recovery after an error
 * look at lines (see #atStatementStart).
 */
class Parser {
  #tokens;
  #pos = 0;
  #depth = 0;
  // The column that statements start at: the column of the first token.
  #statementColumn;

  /** @type {ExpressError[]} */
  errors = [];

  /**
   * What the compiler corrected for the model, which are not errors.
   *
   * @type {ExpressError[]}
   */
  repairs = [];

  constructor(tokens) {
    this.#tokens = tokens;
    this.#statementColumn = tokens[0]?.column ?? 0;
  }

  /**
   * Parse every statement. A statement with a syntax error is reported and
   * dropped, and parsing continues at the next line that starts a statement.
   *
   * @returns {object[]}
   */
  parseProgram() {
    const statements = [];
    while (this.#pos < this.#tokens.length) {
      const start = this.#pos;
      this.#depth = 0;
      try {
        statements.push(this.#parseStatement());
      } catch (error) {
        if (!(error instanceof ExpressSyntaxError)) {
          throw error;
        }
        this.errors.push({ line: error.line, message: error.message });
        this.#pos = Math.max(this.#pos, start + 1);
        while (this.#pos < this.#tokens.length && !this.#atStatementStart()) {
          this.#pos++;
        }
      }
    }
    return statements;
  }

  /**
   * Is the next token the start of a statement: a name or a data path, then
   * "=", no further right than the first statement of the text?
   */
  #atStatementStart() {
    const token = this.#tokens[this.#pos];
    const next = this.#tokens[this.#pos + 1];
    return (
      token?.column <= this.#statementColumn &&
      (token.type == "identifier" || token.type == "path") &&
      next?.type == "="
    );
  }

  /**
   * A model drops the last bracket of a long statement now and then. The next
   * statement starts on its own line, so the open bracket is closed there and
   * the statement is kept.
   *
   * Inside brackets, `title="A"` at the start of a line is a keyword argument
   * and not a statement. So the next statement must be a data path
   * (`$/rows = ...`) or a call (`hdr = Header(...)`).
   *
   * @param {string} close - The closing bracket that must be here.
   * @returns {boolean} True when the next token starts a statement.
   */
  #closesAtNextStatement(close) {
    if (!this.#atStatementStart()) {
      return false;
    }
    const isCall =
      this.#peek(2)?.type == "identifier" && this.#peek(3)?.type == "(";
    if (this.#peek().type != "path" && !isCall) {
      return false;
    }
    this.repairs.push({
      line: this.#tokens[this.#pos - 1].line,
      message: `added the missing "${close}"`,
    });
    return true;
  }

  #peek(offset = 0) {
    return this.#tokens[this.#pos + offset];
  }

  #next() {
    const token = this.#tokens[this.#pos];
    if (!token) {
      const last = this.#tokens.at(-1);
      throw new ExpressSyntaxError("the text ends too soon", last?.line ?? 1);
    }
    this.#pos++;
    return token;
  }

  #expect(type) {
    const token = this.#next();
    if (token.type != type) {
      throw this.#unexpected(token, `"${type}"`);
    }
    return token;
  }

  #unexpected(token, wanted) {
    const found =
      token.type == "string" ? "a string" : `"${String(token.value)}"`;
    return new ExpressSyntaxError(
      `found ${found} where ${wanted} must be`,
      token.line
    );
  }

  #parseStatement() {
    const token = this.#next();
    if (token.type == "path") {
      this.#expect("=");
      return {
        kind: "data",
        path: token.value,
        value: this.#parseValue(),
        line: token.line,
      };
    }
    if (token.type == "identifier" && this.#peek()?.type == "=") {
      this.#pos++;
      return {
        kind: "variable",
        name: token.value,
        value: this.#parseValue(),
        line: token.line,
      };
    }
    if (token.type == "identifier" && this.#peek()?.type == "(") {
      return { kind: "call", call: this.#parseCall(token), line: token.line };
    }
    throw this.#unexpected(token, "a statement");
  }

  #parseValue() {
    const token = this.#next();
    if (++this.#depth > MAX_NESTING) {
      throw new ExpressSyntaxError("the value is nested too deep", token.line);
    }
    try {
      return this.#parseValueOf(token);
    } finally {
      this.#depth--;
    }
  }

  #parseValueOf(token) {
    switch (token.type) {
      case "string":
      case "number":
        return { type: "literal", value: token.value };
      case "path":
        return { type: "path", value: token.value };
      case "[":
        return { type: "list", items: this.#parseItems("]") };
      case "{":
        return { type: "map", entries: this.#parseEntries() };
      case "identifier":
        if (token.value == "true" || token.value == "false") {
          return { type: "literal", value: token.value == "true" };
        }
        if (token.value == "null") {
          return { type: "literal", value: null };
        }
        if (token.value == "_") {
          return { type: "skip" };
        }
        if (this.#peek()?.type == "(") {
          return this.#parseCall(token);
        }
        return { type: "reference", name: token.value, line: token.line };
    }
    throw this.#unexpected(token, "a value");
  }

  #parseItems(close) {
    const items = [];
    while (this.#peek()?.type != close) {
      if (this.#closesAtNextStatement(close)) {
        return items;
      }
      items.push(this.#parseValue());
      if (this.#peek()?.type == ",") {
        this.#pos++;
      } else if (this.#peek()?.type != close) {
        if (this.#closesAtNextStatement(close)) {
          return items;
        }
        throw this.#unexpected(this.#next(), `"," or "${close}"`);
      }
    }
    this.#pos++;
    return items;
  }

  #parseEntries() {
    const entries = [];
    while (this.#peek()?.type != "}") {
      if (this.#closesAtNextStatement("}")) {
        return entries;
      }
      const key = this.#next();
      if (!["identifier", "string", "number"].includes(key.type)) {
        throw this.#unexpected(key, "a map key");
      }
      this.#checkKey(key);
      // Models that think in Python write `key=value` now and then.
      const separator = this.#next();
      if (separator.type != ":" && separator.type != "=") {
        throw this.#unexpected(separator, '":"');
      }
      entries.push([String(key.value), this.#parseValue()]);
      if (this.#peek()?.type == ",") {
        this.#pos++;
      } else if (this.#peek()?.type != "}") {
        if (this.#closesAtNextStatement("}")) {
          return entries;
        }
        throw this.#unexpected(this.#next(), '"," or "}"');
      }
    }
    this.#pos++;
    return entries;
  }

  #checkKey(token) {
    if (token.value === UNSAFE_KEY) {
      throw new ExpressSyntaxError(
        `"${UNSAFE_KEY}" is not a usable key`,
        token.line
      );
    }
  }

  #parseCall(nameToken) {
    this.#expect("(");
    const call = {
      type: "call",
      name: nameToken.value,
      line: nameToken.line,
      positional: [],
      keywords: [],
    };
    while (this.#peek()?.type != ")") {
      if (this.#closesAtNextStatement(")")) {
        return call;
      }
      // `key=value`. A model writes `key: value` here now and then, as in a
      // map.
      const separator = this.#peek(1)?.type;
      if (
        this.#peek()?.type == "identifier" &&
        (separator == "=" || separator == ":")
      ) {
        const key = this.#next();
        this.#checkKey(key);
        this.#pos++;
        call.keywords.push([key.value, this.#parseValue()]);
      } else if (call.keywords.length) {
        // Its position says nothing after a keyword argument.
        throw new ExpressSyntaxError(
          `${call.name} has an argument with no name after "${call.keywords.at(-1)[0]}"`,
          this.#peek().line
        );
      } else {
        call.positional.push(this.#parseValue());
      }
      if (this.#peek()?.type == ",") {
        this.#pos++;
      } else if (this.#peek()?.type != ")") {
        if (this.#closesAtNextStatement(")")) {
          return call;
        }
        throw this.#unexpected(this.#next(), '"," or ")"');
      }
    }
    this.#pos++;
    return call;
  }
}

/**
 * Follow a `#/$defs/<name>` reference to its schema.
 *
 * @param {object} schema
 * @param {A2UICatalog} catalog
 * @returns {object}
 */
function resolveSchema(schema, catalog) {
  let resolved = schema;
  for (let depth = 0; resolved?.$ref && depth < 8; depth++) {
    resolved = catalog.$defs?.[refName(resolved)];
  }
  return resolved ?? {};
}

function refName(schema) {
  return schema?.$ref?.split("/").pop();
}

/**
 * The properties of a component in catalog order, which is the order of the
 * positional arguments.
 *
 * @param {A2UICatalog} catalog
 * @param {string} type
 * @returns {Record<string, object>}
 */
function componentProperties(catalog, type) {
  return resolveSchema(catalog.components[type], catalog).properties ?? {};
}

/** Builds the surface from parsed statements. */
class Compiler {
  #catalog;
  #errors;
  // Lower-case component name -> catalog name; models vary the case.
  #types = new Map();
  // Variable name -> the value node assigned to it.
  #variables = new Map();
  // Variable name -> id of the component the variable holds.
  #componentIds = new Map();
  #usedIds = new Set();
  #resolving = new Set();
  #components = [];
  #repairs;
  #valueCount = 0;

  constructor(catalog, errors, repairs) {
    this.#catalog = catalog;
    this.#errors = errors;
    this.#repairs = repairs;
    for (const name of Object.keys(catalog.components ?? {})) {
      this.#types.set(name.toLowerCase(), name);
    }
  }

  /**
   * @param {object[]} statements
   * @returns {A2UISurface|null} Null when the text defines no component.
   */
  run(statements) {
    const dataStatements = [];
    for (const statement of statements) {
      if (statement.kind == "variable") {
        if (this.#variables.has(statement.name)) {
          // The second statement is not used: it would replace a component
          // that the page outline can refer to two times.
          this.#error(
            statement.line,
            `the name "${statement.name}" is used for two statements`
          );
        } else {
          this.#variables.set(statement.name, statement.value);
        }
      } else if (statement.kind == "data") {
        dataStatements.push(statement);
      } else if (statement.call.name != SURFACE_STATEMENT) {
        this.#error(
          statement.line,
          `"${statement.call.name}" is not supported`
        );
      }
    }
    for (const [name, node] of this.#variables) {
      if (this.#componentType(node)) {
        const id = this.#explicitId(node) ?? name;
        this.#componentIds.set(name, id);
        this.#usedIds.add(id);
      }
    }
    for (const [name, node] of this.#variables) {
      if (this.#componentIds.has(name)) {
        this.#buildComponent(node, this.#componentIds.get(name));
      }
    }
    if (!this.#components.length) {
      return null;
    }
    this.#dropMissingChildren();
    const dataModel = {};
    for (const statement of dataStatements) {
      const value = this.#evaluate(statement.value);
      if (value !== undefined) {
        this.#assignData(dataModel, statement.path, value, statement.line);
      }
    }
    return { components: this.#components, dataModel };
  }

  #error(line, message) {
    this.#errors.push({ line, message });
  }

  /**
   * A model lists a child in the page outline now and then, and writes no
   * statement for it. The reference is taken out of the child list, so the
   * page keeps the components it does have.
   */
  #dropMissingChildren() {
    const ids = new Set(this.#components.map(component => component.id));
    for (const component of this.#components) {
      const properties = componentProperties(
        this.#catalog,
        component.component
      );
      for (const [key, schema] of Object.entries(properties)) {
        const children = component[key];
        if (refName(schema) != "ChildList" || !Array.isArray(children)) {
          continue;
        }
        component[key] = children.filter(id => {
          if (typeof id != "string" || ids.has(id)) {
            return true;
          }
          this.#repairs.push({
            line: 0,
            message: `removed "${id}" from ${component.id}.${key}: no such component`,
          });
          return false;
        });
      }
    }
  }

  #componentType(node) {
    return node?.type == "call"
      ? this.#types.get(node.name.toLowerCase())
      : undefined;
  }

  #explicitId(node) {
    const id = node.keywords.find(([key]) => key == "id")?.[1];
    return id?.type == "literal" && typeof id.value == "string"
      ? id.value
      : undefined;
  }

  #buildComponent(node, id) {
    const type = this.#componentType(node);
    const properties = componentProperties(this.#catalog, type);
    const names = Object.keys(properties);
    const component = { id, component: type };
    const assigned = new Set();
    const assign = (key, valueNode) => {
      let value = this.#mapTypeCall(valueNode, properties[key]);
      value ??= this.#evaluate(valueNode);
      if (typeof value == "string" && refName(properties[key]) == "ChildList") {
        value = [value];
      }
      // A null argument means "not set", as "_" does.
      if (value === undefined || value === null) {
        return;
      }
      if (assigned.has(key)) {
        this.#error(node.line, `${type} gets "${key}" two times`);
        return;
      }
      assigned.add(key);
      component[key] = value;
    };
    if (node.positional.length > names.length) {
      this.#error(
        node.line,
        `${type} takes at most ${names.length} arguments: ${names.join(", ")}`
      );
    }
    node.positional.slice(0, names.length).forEach((valueNode, index) => {
      assign(names[index], valueNode);
    });
    for (const [key, valueNode] of node.keywords) {
      if (key != "id") {
        // An unknown keyword stays on the component, so validation names it.
        assign(key, valueNode);
      }
    }
    this.#components.push(component);
  }

  /**
   * Some map types have the name of a component: `references` of a Header is
   * the map type SourceLinks, and SourceLinks is also a component. A model
   * then writes the map as a call, `references=SourceLinks(items=[...])`. The
   * keyword arguments of that call are the map.
   *
   * @param {object} node
   * @param {object} [schema] - The schema of the property that gets the value.
   * @returns {object|undefined} Undefined when the node is not such a call.
   */
  #mapTypeCall(node, schema) {
    const mapType = refName(schema);
    if (
      node.type != "call" ||
      !mapType ||
      mapType in BUILTIN_TYPES ||
      mapType != this.#componentType(node) ||
      node.positional.length
    ) {
      return undefined;
    }
    this.#repairs.push({
      line: node.line,
      message: `read ${mapType}(...) as a map`,
    });
    return this.#evaluate({ type: "map", entries: node.keywords });
  }

  /**
   * The JSON value of a node. Undefined means "leave the property out".
   *
   * @param {object} node
   * @returns {any}
   */
  #evaluate(node) {
    if (++this.#valueCount > MAX_VALUES) {
      throw new ExpressLimitError(
        `the page has more than ${MAX_VALUES} values`
      );
    }
    switch (node.type) {
      case "literal":
        return node.value;
      case "skip":
        return undefined;
      case "path":
        return { path: node.value.slice(1) };
      case "list":
        return node.items
          .map(item => this.#evaluate(item))
          .filter(item => item !== undefined);
      case "map": {
        const map = {};
        for (const [key, valueNode] of node.entries) {
          const value = this.#evaluate(valueNode);
          if (value !== undefined) {
            map[key] = value;
          }
        }
        return map;
      }
      case "reference":
        return this.#evaluateReference(node);
      case "call":
        return this.#evaluateCall(node);
    }
    return undefined;
  }

  #evaluateReference(node) {
    const { name } = node;
    if (this.#componentIds.has(name)) {
      return this.#componentIds.get(name);
    }
    if (!this.#variables.has(name)) {
      // The id of a component that this text does not define. Validation
      // reports it when the surface has no such component.
      return name;
    }
    if (this.#resolving.has(name)) {
      this.#error(node.line, `"${name}" refers to itself`);
      return undefined;
    }
    if (this.#resolving.size >= MAX_NESTING) {
      this.#error(node.line, `"${name}" is nested too deep`);
      return undefined;
    }
    // A variable that holds a plain value is written out where it is used.
    this.#resolving.add(name);
    const value = this.#evaluate(this.#variables.get(name));
    this.#resolving.delete(name);
    return value;
  }

  #evaluateCall(node) {
    if (node.name == TEMPLATE_HELPER) {
      const [path, template] = node.positional.map(arg => this.#evaluate(arg));
      if (typeof path?.path != "string" || typeof template != "string") {
        this.#error(
          node.line,
          `${TEMPLATE_HELPER} takes a data path and a component`
        );
        return undefined;
      }
      return { componentId: template, path: path.path };
    }
    const type = this.#componentType(node);
    if (!type) {
      this.#error(node.line, `"${node.name}" is not a component`);
      return undefined;
    }
    // A component written inside another one gets an id and is referred to
    // by it, as the flat component list requires.
    let id = this.#explicitId(node);
    for (let n = 1; !id || this.#usedIds.has(id); n++) {
      id = `${type.toLowerCase()}_${n}`;
    }
    this.#usedIds.add(id);
    this.#buildComponent(node, id);
    return id;
  }

  /**
   * Set `value` at a `$/a/b/0` path of the data model. Missing parents are
   * made: a list when the next segment is an index, a map otherwise.
   *
   * @param {object} dataModel
   * @param {string} path - The path token, with its `$`.
   * @param {any} value
   * @param {number} line
   */
  #assignData(dataModel, path, value, line) {
    const segments = path
      .slice(1)
      .split("/")
      .filter(Boolean)
      // JSON Pointer escapes: "~1" is "/" and "~0" is "~" in a segment.
      .map(segment => segment.replaceAll("~1", "/").replaceAll("~0", "~"));
    if (segments.includes(UNSAFE_KEY)) {
      this.#error(line, `"${path}" is not a usable data path`);
      return;
    }
    if (!segments.length) {
      if (!value || typeof value != "object" || Array.isArray(value)) {
        this.#error(line, "the data model root must be a map");
        return;
      }
      Object.assign(dataModel, value);
      return;
    }
    const isIndex = segment => LIST_INDEX.test(segment);
    let target = dataModel;
    for (const [index, segment] of segments.entries()) {
      if (Array.isArray(target)) {
        if (!isIndex(segment)) {
          this.#error(
            line,
            `"${path}": "${segment}" is not a list index (0 to 9999)`
          );
          return;
        }
        while (target.length < Number(segment)) {
          target.push(null);
        }
      }
      if (index == segments.length - 1) {
        target[segment] = value;
        return;
      }
      if (!target[segment] || typeof target[segment] != "object") {
        target[segment] = isIndex(segments[index + 1]) ? [] : {};
      }
      target = target[segment];
    }
  }
}

/**
 * How a property schema reads in a signature, for example `string or $/path`
 * or `[Field, ...] (1 to 6 items)`.
 *
 * @param {object} schema
 * @returns {string}
 */
function typeText(schema) {
  if (!schema) {
    return "any";
  }
  if (schema.$ref) {
    const name = refName(schema);
    return BUILTIN_TYPES[name] ?? name;
  }
  if (schema.enum) {
    return schema.enum.map(value => JSON.stringify(value)).join(" | ");
  }
  if (schema.oneOf) {
    return [...new Set(schema.oneOf.map(typeText))].join(" or ");
  }
  switch (schema.type) {
    case "array": {
      const items = schema.items ? `[${typeText(schema.items)}, ...]` : "[...]";
      const { minItems, maxItems } = schema;
      if (minItems != null && maxItems != null) {
        return `${items} (${minItems} to ${maxItems} items)`;
      }
      if (maxItems != null) {
        return `${items} (at most ${maxItems} items)`;
      }
      return minItems ? `${items} (not empty)` : items;
    }
    case "object":
      return mapText(schema);
    case "string":
      return "string";
    case "number":
    case "integer":
      return "number";
    case "boolean":
      return "true | false";
  }
  return "any";
}

function mapText(schema) {
  const required = new Set(schema.required ?? []);
  const entries = Object.entries(schema.properties ?? {}).map(
    ([key, property]) =>
      `${key}${required.has(key) ? "" : "?"}: ${typeText(property)}`
  );
  if (schema.additionalProperties !== false) {
    entries.push("...");
  }
  return `{${entries.join(", ")}}`;
}

/**
 * The rules a schema sets across its properties, as sentences.
 *
 * @param {object} schema
 * @returns {string[]}
 */
function crossPropertyRules(schema) {
  const rules = [];
  const alternatives = (schema.anyOf ?? [])
    .map(option => option.required?.join(" and "))
    .filter(Boolean);
  if (alternatives.length) {
    rules.push(`Needs at least one of: ${alternatives.join(", ")}.`);
  }
  for (const [key, needed] of Object.entries(schema.dependentRequired ?? {})) {
    rules.push(`"${key}" needs ${needed.map(n => `"${n}"`).join(" and ")}.`);
  }
  return rules;
}

/**
 * What a schema says about a property in words: its description and its
 * default value.
 *
 * @param {object} property
 * @returns {string} "" when the schema has neither.
 */
function propertyNote(property) {
  const description = property.description?.trim() ?? "";
  if (property.default === undefined) {
    return description;
  }
  const fallback = `Default: ${JSON.stringify(property.default)}.`;
  if (!description) {
    return fallback;
  }
  return `${description}${ENDS_SENTENCE.test(description) ? "" : "."} ${fallback}`;
}

function describeProperties(schema) {
  return Object.entries(schema.properties ?? {})
    .map(([key, property]) => [key, propertyNote(property)])
    .filter(([, note]) => note)
    .map(([key, note]) => `  ${key}: ${note}`);
}

/** Turns a surface back into Express text. */
class Decompiler {
  #catalog;
  // Component id -> the variable that holds the component.
  #variableNames = new Map();

  constructor(catalog) {
    this.#catalog = catalog;
  }

  /**
   * @param {A2UISurface} surface
   * @returns {string}
   */
  run(surface) {
    const components = surface.components ?? [];
    const taken = new Set();
    for (const { id } of components) {
      let name = WHOLE_IDENTIFIER.test(id) ? id : toIdentifier(id);
      for (let n = 2; taken.has(name) || RESERVED_WORDS.has(name); n++) {
        name = `${toIdentifier(id)}_${n}`;
      }
      taken.add(name);
      this.#variableNames.set(id, name);
    }
    // The root first: it is the outline of the page. The data comes last, as
    // it does in the JSON form of a surface.
    const lines = [
      ...components.filter(component => component.id == ROOT_ID),
      ...components.filter(component => component.id != ROOT_ID),
    ].map(component => this.#statement(component));
    // A key that a `$/key` path cannot hold (a space, a ":", no characters)
    // goes into one statement for the data model root: `$ = {"per night": 1}`.
    const rootEntries = {};
    for (const [key, value] of Object.entries(surface.dataModel ?? {})) {
      const path = pathText(`/${escapeSegment(key)}`);
      if (key && path.startsWith("$")) {
        lines.push(`${path} = ${rowsText(value)}`);
      } else {
        rootEntries[key] = value;
      }
    }
    if (Object.keys(rootEntries).length) {
      lines.push(`$ = ${valueText(rootEntries)}`);
    }
    return `${SENTINEL_OPEN}\n${lines.join("\n")}\n${SENTINEL_CLOSE}`;
  }

  #statement(component) {
    const { id, component: type, ...values } = component;
    const properties = this.#catalog.components?.[type]
      ? componentProperties(this.#catalog, type)
      : {};
    const args = [];
    // Keyword arguments only: builds with other catalog versions read this
    // text, and a positional argument is right for one property order only.
    for (const [key, schema] of Object.entries(properties)) {
      if (key in values) {
        args.push(`${key}=${this.#propertyText(values[key], schema)}`);
        delete values[key];
      }
    }
    for (const [key, value] of Object.entries(values)) {
      if (WHOLE_IDENTIFIER.test(key)) {
        args.push(`${key}=${valueText(value)}`);
      }
    }
    const name = this.#variableNames.get(id);
    if (name != id) {
      args.push(`id=${JSON.stringify(id)}`);
    }
    return `${name} = ${type}(${args.join(", ")})`;
  }

  #propertyText(value, schema) {
    const kind = refName(schema);
    if (kind == "ComponentId" && typeof value == "string") {
      return this.#reference(value);
    }
    if (kind == "ChildList") {
      if (Array.isArray(value)) {
        return `[${value.map(id => this.#reference(id)).join(", ")}]`;
      }
      if (typeof value?.componentId == "string") {
        return `${TEMPLATE_HELPER}(${pathText(value.path)}, ${this.#reference(value.componentId)})`;
      }
    }
    return valueText(value);
  }

  #reference(id) {
    return this.#variableNames.get(id) ?? JSON.stringify(id);
  }
}

/**
 * A variable name for a component id that is not a name: each character that
 * a name cannot hold becomes "_", and a first character that cannot start a
 * name gets "_" before it. `top-3` gives `top_3`, `3d` gives `_3d`.
 *
 * @param {string} id
 * @returns {string}
 */
function toIdentifier(id) {
  const name = String(id).replace(NOT_NAME_CHARACTER, "_");
  return NAME_START.test(name) ? name : `_${name}`;
}

function escapeSegment(segment) {
  return segment.replaceAll("~", "~0").replaceAll("/", "~1");
}

/**
 * A binding as `$/path`, or as a map when the path has characters the short
 * form cannot hold.
 *
 * @param {string} path
 * @returns {string}
 */
function pathText(path) {
  const token = `$${path}`;
  DATA_PATH.lastIndex = 0;
  return DATA_PATH.exec(token)?.[0] == token
    ? token
    : `{path: ${JSON.stringify(path)}}`;
}

function valueText(value) {
  if (Array.isArray(value)) {
    return `[${value.map(valueText).join(", ")}]`;
  }
  if (value && typeof value == "object") {
    const keys = Object.keys(value).filter(key => key != UNSAFE_KEY);
    if (
      keys.length == 1 &&
      keys[0] == "path" &&
      typeof value.path == "string"
    ) {
      return pathText(value.path);
    }
    const entries = keys.map(
      key =>
        `${WHOLE_IDENTIFIER.test(key) && !RESERVED_WORDS.has(key) ? key : JSON.stringify(key)}: ${valueText(value[key])}`
    );
    return `{${entries.join(", ")}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * A data model value, with a list of maps written one map per line.
 *
 * @param {any} value
 * @returns {string}
 */
function rowsText(value) {
  const isRows =
    Array.isArray(value) &&
    value.length > 1 &&
    value.every(item => item && typeof item == "object");
  return isRows
    ? `[\n${value.map(item => `  ${valueText(item)}`).join(",\n")}\n]`
    : valueText(value);
}

export const AITabExpress = {
  /**
   * The Express part of a model reply, or null when the reply is not Express
   * (a JSON surface or a JSON error object).
   *
   * @param {string} text
   * @returns {string|null}
   */
  extract(text) {
    // A model names the tags in a sentence before the page now and then
    // ("the page is between <a2ui> and </a2ui>"). So the block is the first
    // one that assigns the root component, or the last one when none does.
    let block = null;
    for (const open of text.matchAll(OPEN_TAG)) {
      const rest = text.slice(open.index + open[0].length);
      const close = CLOSE_TAG.exec(rest);
      // A reply that stops before the closing tag is still compiled, so the
      // errors say what is missing. A closing tag with a typing error
      // ("</aui>") is cut off.
      block = close
        ? rest.slice(0, close.index)
        : rest.replace(WRONG_CLOSING_TAG, "");
      if (ROOT_STATEMENT.test(block)) {
        break;
      }
    }
    if (block !== null) {
      return block.replace(CODE_FENCE_LINE, "");
    }
    // A model can forget the tags. A line that assigns the root component is
    // enough to know that this is Express and not JSON.
    if (ROOT_STATEMENT.test(text) && !STARTS_AS_JSON.test(text)) {
      return text.replace(CODE_FENCE_LINE, "");
    }
    return null;
  },

  /**
   * Compile Express text to a surface. The surface is not validated here.
   *
   * @param {string} text - The Express statements, without the tags.
   * @param {A2UICatalog} catalog
   * @returns {{surface: A2UISurface|null, errors: ExpressError[],
   *   repairs: ExpressError[]}} `surface` is null when the text defines no
   *   component or asks for too many values. `errors` lists what the
   *   compiler dropped; a surface can still come back with them. `repairs`
   *   lists what it corrected.
   */
  compile(text, catalog) {
    const { tokens, error } = tokenize(text);
    const parser = new Parser(tokens);
    const statements = parser.parseProgram();
    const errors = [...parser.errors];
    if (error) {
      errors.push(error);
    }
    let surface = null;
    try {
      surface = new Compiler(catalog, errors, parser.repairs).run(statements);
    } catch (limit) {
      if (!(limit instanceof ExpressLimitError)) {
        throw limit;
      }
      errors.push({ line: 0, message: limit.message });
    }
    errors.sort((a, b) => a.line - b.line);
    return { surface, errors, repairs: parser.repairs };
  },

  /**
   * Write a surface as Express text, with the tags. `compile` of the result
   * gives the same surface back.
   *
   * @param {A2UISurface} surface
   * @param {A2UICatalog} catalog
   * @returns {string}
   */
  decompile(surface, catalog) {
    return new Decompiler(catalog).run(surface);
  },

  /**
   * Describe the catalog for a prompt's `{signatures}` placeholder: one
   * signature for each component, with its arguments in positional order,
   * then the map types the arguments use.
   *
   * @param {A2UICatalog} catalog
   * @returns {string}
   */
  signatures(catalog) {
    const parts = ["COMPONENTS"];
    for (const [name, entry] of Object.entries(catalog.components ?? {})) {
      const schema = resolveSchema(entry, catalog);
      const required = new Set(schema.required ?? []);
      const properties = Object.entries(schema.properties ?? {});
      const signature = properties
        .map(([key]) => (required.has(key) ? key : `${key}?`))
        .join(", ");
      const description = entry.description ?? schema.description;
      parts.push(
        [
          `${name}(${signature})`,
          ...(description ? [`  ${description}`] : []),
          ...properties.map(([key, property]) => {
            const note = propertyNote(property);
            return `  ${key}: ${typeText(property)}${note ? `. ${note}` : ""}`;
          }),
          ...crossPropertyRules(schema).map(rule => `  ${rule}`),
        ].join("\n")
      );
    }
    parts.push("MAP TYPES");
    for (const [name, schema] of Object.entries(catalog.$defs ?? {})) {
      if (name in BUILTIN_TYPES) {
        continue;
      }
      parts.push(
        [
          `${name} = ${typeText(schema)}`,
          ...(schema.description ? [`  ${schema.description}`] : []),
          ...describeProperties(schema),
          ...crossPropertyRules(schema).map(rule => `  ${rule}`),
        ].join("\n")
      );
    }
    return parts.join("\n\n");
  },
};
