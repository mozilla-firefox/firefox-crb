package org.mozilla.test;

import java.util.List;

/** Every excluded member position, each beside a sibling that has to survive. */
public class TestExperimentalMembers {
    public TestExperimentalMembers() {}

    @TestExperimentalApi
    public TestExperimentalMembers(boolean excluded) {}

    @TestExperimentalApi
    public String excludedReferenceMethod() {
        return null;
    }

    public String includedReferenceMethod() {
        return null;
    }

    @TestExperimentalApi
    public int excludedPrimitiveMethod() {
        return 0;
    }

    public int includedPrimitiveMethod() {
        return 0;
    }

    @TestExperimentalApi
    public void excludedVoidMethod() {}

    public void includedVoidMethod() {}

    // FIELD is not a target of the marker, so this is a type annotation only and the field stays.
    @TestExperimentalApi
    public static final int INCLUDED_TYPE_USE_FIELD = 1;

    /** Annotates the type argument rather than the return type, so the method has to survive. */
    public List<@TestExperimentalApi String> includedNestedTypeUse() {
        return null;
    }

    @TestExperimentalApiExtra
    public String includedDecoyMethod() {
        return null;
    }

    @TestExperimentalApi
    public static class ExcludedNested {
        public ExcludedNested() {}
    }

    public static class IncludedNested {
        public IncludedNested() {}
    }
}
