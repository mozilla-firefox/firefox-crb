package org.mozilla.test;

/**
 * Survives even though visitSupertypes() finds @TestExperimentalApi on its super class: the marker
 * is not @Inherited, so exclusion is not inherited either. The inherited @A still prints, which
 * shows the merged annotation list is only used for printing. The resulting extends clause names a
 * type this file no longer declares, which is the documented limitation.
 */
public class TestExperimentalDerived extends TestExperimentalBase {
    public TestExperimentalDerived() {}
}
