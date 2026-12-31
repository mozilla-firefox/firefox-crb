/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AITabExpress } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/aitab/AITabExpress.sys.mjs"
);

// A small catalog with the shapes the packaged one has: id references, a
// child list, bindable strings and lists, map types, and a component that is
// a reference to a map type, which is also the type of a property.
const CATALOG = {
  $defs: {
    ComponentId: { type: "string" },
    DataBinding: {
      type: "object",
      required: ["path"],
      properties: { path: { type: "string" } },
    },
    DynamicString: {
      oneOf: [{ type: "string" }, { $ref: "#/$defs/DataBinding" }],
    },
    ChildList: {
      oneOf: [{ type: "array", items: { $ref: "#/$defs/ComponentId" } }],
    },
    Field: {
      type: "object",
      description: "A column of a table.",
      required: ["key"],
      additionalProperties: false,
      properties: {
        key: { type: "string", description: "Name of the row value." },
        type: { enum: ["text", "number"], default: "text" },
      },
    },
    Links: {
      type: "object",
      required: ["items"],
      additionalProperties: false,
      properties: {
        title: { $ref: "#/$defs/DynamicString" },
        items: {
          oneOf: [{ type: "array" }, { $ref: "#/$defs/DataBinding" }],
        },
      },
    },
  },
  components: {
    Page: {
      type: "object",
      description: "Root container.",
      required: ["header", "children"],
      properties: {
        header: { $ref: "#/$defs/ComponentId" },
        children: { $ref: "#/$defs/ChildList" },
      },
    },
    Header: {
      type: "object",
      required: ["title"],
      properties: {
        eyebrow: { $ref: "#/$defs/DynamicString" },
        title: { $ref: "#/$defs/DynamicString", description: "Page title." },
        subhead: { $ref: "#/$defs/DynamicString" },
        references: { $ref: "#/$defs/Links" },
      },
    },
    TextBlock: {
      type: "object",
      anyOf: [{ required: ["lead"] }, { required: ["paragraphs"] }],
      properties: {
        lead: { $ref: "#/$defs/DynamicString" },
        paragraphs: { type: "array", items: { type: "string" } },
      },
    },
    Table: {
      type: "object",
      required: ["columns", "rows"],
      properties: {
        title: { $ref: "#/$defs/DynamicString" },
        columns: {
          type: "array",
          minItems: 1,
          maxItems: 6,
          items: { $ref: "#/$defs/Field" },
        },
        rows: {
          oneOf: [{ type: "array" }, { $ref: "#/$defs/DataBinding" }],
        },
      },
    },
    Links: { $ref: "#/$defs/Links", description: "A list of links." },
  },
};

function compile(text) {
  return AITabExpress.compile(text, CATALOG);
}

function byId(surface) {
  return Object.fromEntries(surface.components.map(c => [c.id, c]));
}

// Assert.deepEqual takes 72 and "72" as equal. This text does not, and it
// does not depend on the order of the keys.
function exact(value) {
  return JSON.stringify(value, (key, item) =>
    item && typeof item == "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : item
  );
}

const PAGE = 'root = Page(hdr, [])\nhdr = Header(title="T")\n';

function errorsOf(text) {
  return compile(text).errors.map(e => `${e.line}: ${e.message}`);
}

add_task(function test_compile_components_and_data() {
  const { surface, errors } = compile(`
root = Page(hdr, [intro, prices, links])
hdr = Header(_, "Lisbon hotels", $/meta/subhead)
intro = TextBlock(lead="Three picks", paragraphs=["One.", "Two."])
prices = Table("Prices", [{key: "name", type: "text"}, {key: "price", type: "number"}], $/hotels)
links = Links(items=$/sources)
$/meta/subhead = "Compared by price"
$/hotels = [
  {name: "Budget Central", price: 72, open: true, note: null},
  {name: "Riverside Grand", price: 182.5, open: false}
]
$/sources = [{title: "Guide", href: "https://example.com/guide"}]
`);
  Assert.deepEqual(errors, [], "the text compiles without errors");
  Assert.deepEqual(
    byId(surface),
    {
      root: {
        id: "root",
        component: "Page",
        header: "hdr",
        children: ["intro", "prices", "links"],
      },
      hdr: {
        id: "hdr",
        component: "Header",
        title: "Lisbon hotels",
        subhead: { path: "/meta/subhead" },
      },
      intro: {
        id: "intro",
        component: "TextBlock",
        lead: "Three picks",
        paragraphs: ["One.", "Two."],
      },
      prices: {
        id: "prices",
        component: "Table",
        title: "Prices",
        columns: [
          { key: "name", type: "text" },
          { key: "price", type: "number" },
        ],
        rows: { path: "/hotels" },
      },
      links: { id: "links", component: "Links", items: { path: "/sources" } },
    },
    "positional, skipped and keyword arguments map to the catalog properties"
  );
  Assert.deepEqual(
    surface.dataModel,
    {
      meta: { subhead: "Compared by price" },
      hotels: [
        { name: "Budget Central", price: 72, open: true, note: null },
        { name: "Riverside Grand", price: 182.5, open: false },
      ],
      sources: [{ title: "Guide", href: "https://example.com/guide" }],
    },
    "data path statements build the data model"
  );
});

add_task(function test_compile_strings() {
  const { surface, errors } = compile(String.raw`
root = Page(hdr, [])
hdr = Header(title="A \"quoted\" title\nwith a break", subhead="""Triple "quotes"
stay""", eyebrow=r"C:\new")
$/single = 'single "quotes"'
$/unicode = "caf\u00e9"
`);
  Assert.deepEqual(errors, [], "every string form is read");
  const { hdr } = byId(surface);
  Assert.equal(hdr.title, 'A "quoted" title\nwith a break', "escapes");
  Assert.equal(hdr.subhead, 'Triple "quotes"\nstay', "triple-quoted string");
  Assert.equal(hdr.eyebrow, "C:\\new", "a raw string keeps its backslash");
  Assert.equal(surface.dataModel.single, 'single "quotes"', "single quotes");
  Assert.equal(surface.dataModel.unicode, "café", "unicode escape");

  const { dataModel } = compile(String.raw`${PAGE}$/path = "C:\Users\q"
$/known = "a\\b\/c\'d\te"`).surface;
  Assert.equal(
    dataModel.path,
    String.raw`C:\Users\q`,
    "a backslash before a letter that is not an escape stays"
  );
  Assert.equal(dataModel.known, "a\\b/c'd\te", "the escapes of JSON");

  Assert.deepEqual(
    errorsOf(
      'root = Page(hdr, [])\nhdr = Header(title="""one\ntwo""")\n$/x = "a" "b"'
    ),
    ["4: found a string where a statement must be"],
    "the lines of a string that has line breaks are counted"
  );
});

add_task(function test_compile_values() {
  const { surface, errors } = compile(`${PAGE}// A comment line.
$/numbers = [-1, +2, .5, 1., 1e3, -2.5E-2] # A comment after a statement.
$/text = "// not a comment # and not this"
$/keys = {5g: true, 0_60: 4.2, 10: "ten", "per night": 72, assigned = 1}
$/a~1b/c~0d = 1
$/list/0/name = "first"`);
  Assert.deepEqual(errors, [], "each value form is read");
  Assert.equal(
    exact(surface.dataModel),
    exact({
      numbers: [-1, 2, 0.5, 1, 1000, -0.025],
      text: "// not a comment # and not this",
      keys: {
        "5g": true,
        "0_60": 4.2,
        10: "ten",
        "per night": 72,
        assigned: 1,
      },
      "a/b": { "c~d": 1 },
      list: [{ name: "first" }],
    }),
    "numbers, comments, map keys and the escapes of a data path"
  );
});

add_task(function test_compile_is_lenient() {
  const { surface, errors } = compile(`
surface("page-1")
# The model can add a comment.
columns = [{"key": "name", "type": "text",},]
root = page(Header(title="Inline"), body)
body = table(columns=columns, rows=[{name: "A"}], extra=1)
$/list/1 = "second"
`);
  Assert.deepEqual(errors, [], "nothing here is an error");
  const components = byId(surface);
  Assert.equal(
    components.root.header,
    "header_1",
    "a component written inline gets an id"
  );
  Assert.equal(components.header_1.title, "Inline");
  Assert.deepEqual(
    components.root.children,
    ["body"],
    "one id in a child list slot becomes a list"
  );
  Assert.equal(
    components.body.component,
    "Table",
    "the component name is matched without regard to case"
  );
  Assert.deepEqual(
    components.body.columns,
    [{ key: "name", type: "text" }],
    "a variable that holds a value is written out where it is used; JSON " +
      "style keys and trailing commas are accepted"
  );
  Assert.equal(
    components.body.extra,
    1,
    "an unknown keyword stays on the component for validation to report"
  );
  Assert.deepEqual(
    surface.dataModel.list,
    [null, "second"],
    "an index past the end of a list pads the list"
  );

  // The arguments of a statement on lines of their own, with no indent and
  // with ":" for "=". A skipped argument and a null argument are not set, so
  // a name can set them later.
  const lines = compile(`root = Page(
header: hdr,
children: []
)
hdr = Header(_, "T", null,
eyebrow="E",
subhead="S"
)`);
  Assert.deepEqual(lines.errors, [], "arguments at the start of a line");
  Assert.deepEqual(lines.repairs, [], "no bracket is added");
  Assert.deepEqual(byId(lines.surface).hdr, {
    id: "hdr",
    component: "Header",
    title: "T",
    eyebrow: "E",
    subhead: "S",
  });

  const template = compile(`root = Page(hdr, _template($/items, card))
hdr = Header(title="T")
card = TextBlock(lead=$/name)`);
  Assert.deepEqual(template.errors, []);
  Assert.deepEqual(
    byId(template.surface).root.children,
    { componentId: "card", path: "/items" },
    "_template makes a child list from a data path"
  );
});

// Some map types have the name of a component, and a model then writes the
// map as a call.
add_task(function test_compile_reads_a_map_type_call_as_a_map() {
  const { surface, errors, repairs } = compile(`root = Page(hdr, [])
hdr = Header(title="T", references=Links(title="Sources", items=$/sources))`);
  Assert.deepEqual(errors, []);
  Assert.deepEqual(
    byId(surface).hdr.references,
    { title: "Sources", items: { path: "/sources" } },
    "the keyword arguments of the call are the map"
  );
  Assert.deepEqual(
    Object.keys(byId(surface)),
    ["root", "hdr"],
    "the call does not become a component"
  );
  Assert.deepEqual(repairs, [{ line: 2, message: "read Links(...) as a map" }]);
});

add_task(function test_compile_reports_errors_and_continues() {
  const { surface, errors } = compile(`root = Page(hdr, [a, b])
hdr = Header(title="Kept")
a = TextBlock(lead="one" "two")
b = TextBlock(lead="Also kept")
openUrl("https://example.com")
$/x = Unknown(1)`);
  Assert.deepEqual(
    errors.map(e => e.line),
    [3, 5, 6],
    "each bad statement is reported with its line"
  );
  Assert.deepEqual(
    Object.keys(byId(surface)).sort(),
    ["b", "hdr", "root"],
    "the statement with the syntax error is dropped; the others compile"
  );

  const truncated = compile('root = Page(hdr, [a])\nhdr = Header(title="Cut');
  Assert.ok(
    truncated.errors.some(e => e.message.includes("closing quote")),
    "a reply that stops inside a string is reported"
  );

  Assert.equal(
    compile('$/only = "data"').surface,
    null,
    "text without a component gives no surface"
  );

  const tooMany = compile(
    'root = Page(hdr, [], "extra")\nhdr = Header("e", "t")'
  );
  Assert.ok(
    tooMany.errors[0].message.includes("at most 2 arguments"),
    "more positional arguments than properties is reported"
  );

  for (const [text, expected, why] of [
    [
      'root = Page(hdr, [])\nhdr = Header(title="One")\nhdr = Header(title="Two")',
      ['3: the name "hdr" is used for two statements'],
      "a second statement does not replace the first one without a word",
    ],
    [
      'root = Page(hdr, [])\nhdr = Header(title="T", "S")',
      ['2: Header has an argument with no name after "title"'],
      "an argument by position after an argument by name",
    ],
    [
      'root = Page(hdr, [])\nhdr = Header("E", "T", title="Again")',
      ['2: Header gets "title" two times'],
      "one property by position and by name",
    ],
    [
      `${PAGE}$/x = "a" "b"\nhdr = Header(title="Two")\n$/y = "cut`,
      [
        "3: found a string where a statement must be",
        '4: the name "hdr" is used for two statements',
        "5: the text ends too soon",
        "5: the string has no closing quote",
      ],
      "the errors of each stage are in the order of the lines",
    ],
    [
      `${PAGE}$/list = [1]\n$/list/99999 = 2\n$/list/length = 5\n$/list/01 = 3`,
      [
        '4: "$/list/99999": "99999" is not a list index (0 to 9999)',
        '5: "$/list/length": "length" is not a list index (0 to 9999)',
        '6: "$/list/01": "01" is not a list index (0 to 9999)',
      ],
      "a data path can only put a value at an index of a list",
    ],
    [`${PAGE}a = [a]\n$/x = a`, ['3: "a" refers to itself'], "a loop of names"],
  ]) {
    Assert.deepEqual(errorsOf(text), expected, why);
  }
});

// The model text is not trusted. A short text must not make a large surface
// or use up the stack.
add_task(function test_compile_has_limits() {
  const deep = `${PAGE}$/x = ${"[".repeat(40)}1${"]".repeat(40)}`;
  Assert.deepEqual(
    errorsOf(deep),
    ["3: the value is nested too deep"],
    "brackets inside brackets"
  );

  const chain = Array.from({ length: 40 }, (_, i) => `v${i} = [v${i + 1}]`);
  Assert.deepEqual(
    errorsOf(`${PAGE}${chain.join("\n")}\nv40 = 1\n$/x = v0`),
    ['34: "v32" is nested too deep'],
    "names inside names; the line is the one that uses the name"
  );

  // Each name holds ten copies of the name before it: 10^6 values from 7
  // lines.
  const copies = Array.from(
    { length: 6 },
    (_, i) => `a${i + 1} = [${Array(10).fill(`a${i}`).join(", ")}]`
  );
  const large = compile(
    `${PAGE}a0 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]\n${copies.join("\n")}\n$/x = a6`
  );
  Assert.equal(large.surface, null, "no surface comes back");
  Assert.deepEqual(large.errors, [
    { line: 0, message: "the page has more than 200000 values" },
  ]);
});

add_task(function test_compile_closes_a_statement_at_the_next_one() {
  // The model left out the last ")" of the first two statements and the "]"
  // and ")" of the third one.
  const { surface, errors, repairs } = compile(`root = Page(hdr, [a, b]
hdr = Header(title="Kept"
a = TextBlock(lead="One", paragraphs=["p1", "p2"
b = TextBlock(lead="Two")
$/x = {y: [1, 2
$/z = 3`);
  Assert.deepEqual(errors, [], "a missing closing bracket is not an error");
  Assert.deepEqual(
    repairs.map(r => r.line),
    [1, 2, 3, 3, 5, 5],
    "each added bracket is recorded with the line of the statement"
  );
  Assert.deepEqual(
    byId(surface),
    {
      root: {
        id: "root",
        component: "Page",
        header: "hdr",
        children: ["a", "b"],
      },
      hdr: { id: "hdr", component: "Header", title: "Kept" },
      a: {
        id: "a",
        component: "TextBlock",
        lead: "One",
        paragraphs: ["p1", "p2"],
      },
      b: { id: "b", component: "TextBlock", lead: "Two" },
    },
    "each statement ends where the next one starts"
  );
  Assert.deepEqual(surface.dataModel, { x: { y: [1, 2] }, z: 3 });

  Assert.ok(
    compile('root = Page(hdr, [])\nhdr = Header(title="Cut"').errors.length,
    "a bracket that is still open at the end of the text is an error"
  );

  const indented = compile(`  root = Page(hdr, [a]
  hdr = Header(title="Kept"
  a = TextBlock(lead="One")`);
  Assert.deepEqual(indented.errors, [], "statements with the same indent");
  Assert.deepEqual(
    indented.repairs.map(r => r.line),
    [1, 2]
  );
  Assert.deepEqual(Object.keys(byId(indented.surface)), ["root", "hdr", "a"]);
});

add_task(function test_compile_corrects_known_model_slips() {
  // "gone" is in the outline and has no statement; one map key has the
  // closing quote of a JSON key.
  const { surface, errors, repairs } = compile(`root = Page(hdr, [a, gone])
hdr = Header(title="Kept")
a = Table(columns=[{key: "name", type": "text"}], rows=[{name: "A"}])`);
  Assert.deepEqual(errors, [], "neither slip is an error");
  Assert.deepEqual(
    byId(surface).root.children,
    ["a"],
    "a child without a statement is taken out of the outline"
  );
  Assert.ok(
    repairs.some(r => r.message.includes('removed "gone" from root.children')),
    "the removed child is recorded"
  );
  Assert.deepEqual(
    byId(surface).a.columns,
    [{ key: "name", type: "text" }],
    "a stray quote after a bare map key is left out"
  );
});

add_task(function test_compile_rejects_the_prototype_key() {
  const { surface, errors } = compile(`root = Page(hdr, [])
hdr = Header(title="Safe", __proto__={polluted: true})
$/__proto__/polluted = true
$/data = {__proto__: {polluted: true}, kept: 1}
$/constructor = {prototype: "kept"}`);
  Assert.equal({}.polluted, undefined, "Object.prototype is untouched");
  Assert.equal(surface.dataModel.polluted, undefined, "and so is the data");
  Assert.deepEqual(
    errors.map(e => e.line),
    [2, 3, 4],
    "each use of the key is an error"
  );
  Assert.equal(
    exact(surface.dataModel),
    '{"constructor":{"prototype":"kept"}}',
    "the other keys of Object.prototype are data keys like any other"
  );
});

add_task(function test_decompile_round_trip() {
  const surface = {
    components: [
      { id: "root", component: "Page", header: "hdr", children: ["t-1"] },
      {
        id: "hdr",
        component: "Header",
        title: { path: "/title" },
        subhead: 'Said "hi"',
      },
      {
        id: "t-1",
        component: "Table",
        columns: [{ key: "name", type: "text" }],
        rows: { path: "/rows" },
      },
    ],
    dataModel: {
      title: "Hotels",
      rows: [
        { name: "A", "per night": 72, link: { path: "not a binding", x: 1 } },
        { name: "B", tags: ["x", "y"], odd: { path: "has space" } },
      ],
    },
  };
  const text = AITabExpress.decompile(surface, CATALOG);
  Assert.ok(
    text.startsWith("<a2ui>\nroot = Page(header=hdr, children=[t_1])\n"),
    `each argument is written by keyword: ${text}`
  );
  Assert.ok(text.endsWith("\n</a2ui>"), "the text is inside the tags");
  Assert.ok(
    text.includes(
      't_1 = Table(columns=[{key: "name", type: "text"}], rows=$/rows, id="t-1")'
    ),
    `an id that is not an identifier is kept with id=: ${text}`
  );
  Assert.ok(text.includes("title=$/title"), "a binding is written as a path");

  const { surface: back, errors } = compile(AITabExpress.extract(text));
  Assert.deepEqual(errors, []);
  Assert.equal(exact(byId(back)), exact(byId(surface)), "components survive");
  Assert.equal(
    exact(back.dataModel),
    exact(surface.dataModel),
    "the data model survives"
  );
});

// Ids and data keys that are not Express names, ids that give the same name,
// and values that look the same as text.
add_task(function test_decompile_round_trip_of_unusual_names() {
  const surface = {
    components: [
      {
        id: "root",
        component: "Page",
        header: "hdr",
        children: ["t-1", "t_1", "true", "3d", "each"],
      },
      {
        id: "hdr",
        component: "Header",
        title: { path: "/a~1b/c d" },
        subhead: 'Said "hi"\\n',
        references: { title: "Sources", items: { path: "/rows" } },
      },
      { id: "t-1", component: "TextBlock", lead: "1" },
      { id: "t_1", component: "TextBlock", lead: "2" },
      { id: "true", component: "TextBlock", lead: "3" },
      { id: "3d", component: "TextBlock", lead: "4" },
      {
        id: "each",
        component: "Page",
        header: "hdr",
        children: { path: "/rows", componentId: "t-1" },
      },
    ],
    dataModel: {
      "a/b": { "c d": "T", "~x": 1 },
      rows: [
        { name: "A", "per night": 72, 5: "five", true: 1, _: 2, "": 3 },
        { name: "B" },
      ],
      "per night": "72",
      "": 0,
      "a:b": [1],
      values: [1, "1", null, true, -0.5],
    },
  };
  const text = AITabExpress.decompile(surface, CATALOG);
  for (const expected of [
    "<a2ui>\nroot = Page(header=hdr, children=[t_1, t_1_2, true_2, _3d, each])\n",
    't_1_2 = TextBlock(lead="2", id="t_1")',
    'true_2 = TextBlock(lead="3", id="true")',
    "each = Page(header=hdr, children=_template($/rows, t_1))",
    '$/a~1b = {"c d": "T", "~x": 1}',
    '$/rows = [\n  {"5": "five", name: "A", "per night": 72, "true": 1, "_": 2, "": 3},\n  {name: "B"}\n]',
    '$ = {"per night": "72", "": 0, "a:b": [1]}\n</a2ui>',
  ]) {
    Assert.ok(text.includes(expected), `the text has ${expected}: ${text}`);
  }

  const {
    surface: back,
    errors,
    repairs,
  } = compile(AITabExpress.extract(text));
  Assert.deepEqual(errors, []);
  Assert.deepEqual(repairs, []);
  Assert.equal(exact(byId(back)), exact(byId(surface)), "components survive");
  Assert.equal(
    exact(back.dataModel),
    exact(surface.dataModel),
    "the data model survives"
  );
});

// A property that a later catalog adds must not move the arguments.
add_task(function test_decompiled_text_does_not_depend_on_property_order() {
  const surface = {
    components: [
      { id: "root", component: "Page", header: "hdr", children: ["prices"] },
      { id: "hdr", component: "Header", eyebrow: "Guide", title: "Hotels" },
      {
        id: "prices",
        component: "Table",
        title: "Prices",
        columns: [{ key: "name" }],
        rows: [{ name: "A" }],
      },
    ],
    dataModel: {},
  };
  const laterCatalog = structuredClone(CATALOG);
  const table = laterCatalog.components.Table;
  table.properties = {
    caption: { type: "string" },
    ...table.properties,
  };
  const header = laterCatalog.components.Header;
  header.properties = {
    eyebrow: header.properties.eyebrow,
    kicker: { type: "string" },
    title: header.properties.title,
    subhead: header.properties.subhead,
    references: header.properties.references,
  };

  const text = AITabExpress.extract(AITabExpress.decompile(surface, CATALOG));
  const { surface: back, errors } = AITabExpress.compile(text, laterCatalog);
  Assert.deepEqual(errors, []);
  Assert.equal(
    exact(byId(back)),
    exact(byId(surface)),
    "a catalog with added properties reads the same components"
  );
});

add_task(function test_extract() {
  Assert.equal(
    AITabExpress.extract(
      "Here it is:\n<a2ui>\nroot = Page(h, [])\n</a2ui>\nDone."
    ),
    "\nroot = Page(h, [])\n",
    "the block between the tags"
  );
  Assert.equal(
    AITabExpress.extract("<a2ui>\nroot = Page(h, ["),
    "\nroot = Page(h, [",
    "a reply cut before the closing tag is still Express"
  );
  Assert.equal(
    AITabExpress.extract("<a2ui>\nroot = Page(h, [])\n</aui>\n"),
    "\nroot = Page(h, [])\n",
    "a closing tag with a typing error is cut off"
  );
  Assert.equal(
    AITabExpress.extract("<\na2ui>\nroot = Page(h, [])\n</ a2ui>"),
    "\nroot = Page(h, [])\n",
    "white space inside a tag does not hide the block"
  );
  Assert.equal(
    AITabExpress.extract("```\nroot = Page(h, [])\n```").trim(),
    "root = Page(h, [])",
    "a root statement without tags is Express"
  );
  Assert.equal(
    AITabExpress.extract(
      "The page is between <a2ui> and </a2ui>.\n<A2UI>\nroot = Page(h, [])\n</A2UI>"
    ),
    "\nroot = Page(h, [])\n",
    "the block is the one with the root statement; the tags can be capitals"
  );
  Assert.equal(
    AITabExpress.extract("<a2ui>\n```python\nroot = Page(h, [])\n```\n</a2ui>"),
    "\n\nroot = Page(h, [])\n\n",
    "code fence lines inside the tags are removed"
  );
  Assert.equal(
    AITabExpress.extract('<a2ui>\n{"error": "Nothing to build."}\n</a2ui>'),
    '\n{"error": "Nothing to build."}\n',
    "a block without a root statement is still the block"
  );
  for (const json of [
    '{"error": "Nothing to build a page from."}',
    '{"components": [{"id": "root"}], "dataModel": {}}',
    '```json\n{"components": []}\n```',
    '{"components": [],\nroot = Page(h, [])',
    "The page could not be built.",
  ]) {
    Assert.equal(AITabExpress.extract(json), null, `not Express: ${json}`);
  }
});

add_task(function test_signatures() {
  const text = AITabExpress.signatures(CATALOG);
  for (const expected of [
    "Page(header, children)\n  Root container.\n  header: id\n  children: [id, ...]",
    "Header(eyebrow?, title, subhead?, references?)",
    "  references: Links",
    "  title: string or $/path. Page title.",
    "TextBlock(lead?, paragraphs?)",
    "  Needs at least one of: lead, paragraphs.",
    "  columns: [Field, ...] (1 to 6 items)",
    "Links(title?, items)\n  A list of links.",
    'Field = {key: string, type?: "text" | "number"}\n  A column of a table.\n  key: Name of the row value.\n  type: Default: "text".',
    "Links = {title?: string or $/path, items: [...] or $/path}",
  ]) {
    Assert.ok(text.includes(expected), `signatures have: ${expected}`);
  }
  Assert.ok(
    !text.includes("DynamicString ="),
    "the shared building blocks are not listed as map types"
  );
});
