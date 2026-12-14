import WebIDL


def WebIDLTest(parser, harness):
    parser.parse(
        """
        interface TestMaybeLatin1 {
          undefined method([MaybeLatin1] DOMString arg);
          undefined unionMethod((long or [MaybeLatin1] DOMString) arg);
          attribute (long or [LegacyNullToEmptyString, MaybeLatin1] DOMString) attr1;
          attribute (long or [MaybeLatin1, LegacyNullToEmptyString] DOMString) attr2;
          attribute [MaybeLatin1] DOMString? nullable;
          undefined defaulted(optional [MaybeLatin1] DOMString arg = "abc");
        };
    """
    )

    results = parser.finish()
    members = results[0].members

    arg = members[0].signatures()[0][1][0]
    harness.ok(arg.type.isDOMString(), "Should be a DOMString")
    harness.ok(arg.type.maybeLatin1, "Should be [MaybeLatin1]")
    harness.ok(not arg.type.legacyNullToEmptyString, "Should not null to empty")

    unionArg = members[1].signatures()[0][1][0]
    stringType = unionArg.type.flatMemberTypes[1]
    harness.ok(stringType.maybeLatin1, "Union member should be [MaybeLatin1]")
    harness.check(
        str(unionArg.type), "LongOrMaybeLatin1String", "Union has the right name"
    )

    nullable = members[4].type
    harness.ok(nullable.nullable(), "Should be nullable")
    harness.ok(nullable.inner.maybeLatin1, "Inner type should be [MaybeLatin1]")

    defaulted = members[5].signatures()[0][1][0]
    harness.ok(defaulted.type.maybeLatin1, "Defaulted should be [MaybeLatin1]")
    harness.check(defaulted.defaultValue.value, "abc", "Has the right default")

    for attr in members[2:4]:
        stringType = attr.type.flatMemberTypes[1]
        harness.ok(stringType.maybeLatin1, "Should be [MaybeLatin1]")
        harness.ok(stringType.legacyNullToEmptyString, "Should null to empty")
        harness.check(
            str(attr.type),
            "LongOrMaybeLatin1NullIsEmptyString",
            "Union has the right name",
        )

    for idl in [
        "interface I { undefined m([MaybeLatin1] USVString arg); };",
        "interface I { undefined m([MaybeLatin1] long arg); };",
        "interface I { undefined m(optional [MaybeLatin1] DOMString arg); };",
        "interface I { undefined m(optional [MaybeLatin1] DOMString? arg); };",
        "interface I { undefined m([MaybeLatin1] DOMString... args); };",
        "interface I { undefined m((long or [MaybeLatin1] DOMString)... args); };",
        "interface I { undefined m(sequence<[MaybeLatin1] DOMString> arg); };",
        "interface I { undefined m(sequence<[MaybeLatin1] DOMString?> arg); };",
        "interface I { undefined m(sequence<(long or [MaybeLatin1] DOMString)> arg); };",
        """
        typedef [MaybeLatin1] DOMString T;
        interface I { undefined m(sequence<T> arg); };
        """,
        "interface I { undefined m(record<DOMString, [MaybeLatin1] DOMString> arg); };",
        "interface I { attribute ObservableArray<[MaybeLatin1] DOMString> a; };",
        "dictionary D { [MaybeLatin1] DOMString m; };",
        "dictionary D { (long or [MaybeLatin1] DOMString) m; };",
        "interface I { maplike<[MaybeLatin1] DOMString, long>; };",
        "interface I { maplike<long, [MaybeLatin1] DOMString>; };",
        "interface I { setlike<[MaybeLatin1] DOMString>; };",
        "interface I { iterable<[MaybeLatin1] DOMString>; getter long (unsigned long i); readonly attribute unsigned long length; };",
        "interface I { iterable<[MaybeLatin1] DOMString, long>; };",
        "interface I { async_iterable<[MaybeLatin1] DOMString>; };",
    ]:
        parser = parser.reset()
        threw = False
        try:
            parser.parse(idl)
            parser.finish()
        except WebIDL.WebIDLError:
            threw = True
        harness.ok(threw, "Should have thrown for: " + idl)
