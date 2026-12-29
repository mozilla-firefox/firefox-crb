/* Any copyright is dedicated to the Public Domain.
 * https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { AITabExpress } = ChromeUtils.importESModule(
  "moz-src:///browser/components/aiwindow/models/aitab/AITabExpress.sys.mjs"
);

// A small catalog with the shapes the packaged one has: id references, a
// child list, bindable strings and lists, map types, and a component that is
// a reference to a map type.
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

add_task(function test_compile_ignores_prototype_keys() {
  const { surface } = compile(`root = Page(hdr, [])
hdr = Header(title="Safe", __proto__={polluted: true})
$/__proto__/polluted = true
$/data = {__proto__: {polluted: true}, kept: 1}`);
  Assert.equal({}.polluted, undefined, "Object.prototype is untouched");
  Assert.deepEqual(surface.dataModel, { data: { kept: 1 } });
  Assert.equal(byId(surface).hdr.polluted, undefined);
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
  Assert.deepEqual(byId(back), byId(surface), "components survive");
  Assert.deepEqual(
    back.dataModel,
    surface.dataModel,
    "the data model survives"
  );
});

// The text that decompile writes is the example in the prompt and the earlier
// page of a conversation. Builds with different catalog versions read it, so a
// property that a later catalog adds must not move the arguments.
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
  };

  const text = AITabExpress.extract(AITabExpress.decompile(surface, CATALOG));
  const { surface: back, errors } = AITabExpress.compile(text, laterCatalog);
  Assert.deepEqual(errors, []);
  Assert.deepEqual(
    byId(back),
    byId(surface),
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
  for (const json of [
    '{"error": "Nothing to build a page from."}',
    '{"components": [{"id": "root"}], "dataModel": {}}',
    '```json\n{"components": []}\n```',
    "The page could not be built.",
  ]) {
    Assert.equal(AITabExpress.extract(json), null, `not Express: ${json}`);
  }
});

add_task(function test_signatures() {
  const text = AITabExpress.signatures(CATALOG);
  for (const expected of [
    "Page(header, children)\n  Root container.\n  header: id\n  children: [id, ...]",
    "Header(eyebrow?, title, subhead?)",
    "  title: string or $/path. Page title.",
    "TextBlock(lead?, paragraphs?)",
    "  Needs at least one of: lead, paragraphs.",
    "  columns: [Field, ...] (1 to 6 items)",
    "Links(title?, items)\n  A list of links.",
    'Field = {key: string, type?: "text" | "number"}\n  A column of a table.\n  key: Name of the row value.\n  type: Default: "text".',
  ]) {
    Assert.ok(text.includes(expected), `signatures have: ${expected}`);
  }
  Assert.ok(
    !text.includes("DynamicString ="),
    "the shared building blocks are not listed as map types"
  );
});
