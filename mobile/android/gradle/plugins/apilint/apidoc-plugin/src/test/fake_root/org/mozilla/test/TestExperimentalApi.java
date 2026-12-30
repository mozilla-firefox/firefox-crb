package org.mozilla.test;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Mirrors org.mozilla.geckoview.ExperimentalGeckoViewApi: declaration targets plus TYPE_USE, no
 * FIELD, and deliberately not @Documented, so the doclet has to find it both on the declaration and
 * on the element's type.
 */
@Retention(RetentionPolicy.CLASS)
@Target({
    ElementType.TYPE,
    ElementType.TYPE_USE,
    ElementType.METHOD,
    ElementType.CONSTRUCTOR,
    ElementType.PACKAGE
})
public @interface TestExperimentalApi {}
