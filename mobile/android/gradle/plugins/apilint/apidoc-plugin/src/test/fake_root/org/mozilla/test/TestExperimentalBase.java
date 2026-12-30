package org.mozilla.test;

/** Excluded together with its nested type. */
@A
@TestExperimentalApi
public class TestExperimentalBase {
    public TestExperimentalBase() {}

    public void baseMethod() {}

    public static class Nested {
        public Nested() {}
    }
}
