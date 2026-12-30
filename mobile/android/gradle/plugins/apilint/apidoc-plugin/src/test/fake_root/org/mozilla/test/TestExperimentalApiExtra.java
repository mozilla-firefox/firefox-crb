package org.mozilla.test;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * A near miss of TestExperimentalApi that is not excluded. Its name contains the excluded one, so
 * this fixture fails if names are ever matched as regexes instead of exactly.
 */
@Retention(RetentionPolicy.CLASS)
@Target({
    ElementType.TYPE,
    ElementType.TYPE_USE,
    ElementType.METHOD,
    ElementType.CONSTRUCTOR
})
public @interface TestExperimentalApiExtra {}
