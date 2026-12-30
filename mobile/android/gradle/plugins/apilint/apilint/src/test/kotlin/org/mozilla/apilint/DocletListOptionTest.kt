/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.apilint

import java.io.File
import org.gradle.external.javadoc.StandardJavadocDocletOptions
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir

/**
 * An unconfigured list option must not reach the doclet at all. Gradle writes `-option ''` for an empty string, and the
 * doclet reads an empty regex as "matches everything", so an option that gets through empties the API file instead of
 * leaving it unfiltered.
 */
class DocletListOptionTest {
    @Test
    fun `values are joined with a colon`() {
        assertEquals("^a\$:^b\$", docletListOption(listOf("^a$", "^b$")))
    }

    @Test
    fun `a single value needs no separator`() {
        assertEquals("^a\$", docletListOption(listOf("^a$")))
    }

    @Test
    fun `an empty list has nothing to pass`() {
        assertNull(docletListOption(emptyList()))
    }

    @Test
    fun `a list of only blanks has nothing to pass`() {
        assertNull(docletListOption(listOf("", "   ")))
    }

    @Test
    fun `blank values are dropped from a list that has real ones`() {
        assertEquals("^a\$", docletListOption(listOf("", "^a$")))
    }

    @Test
    fun `an option with values reaches the javadoc options file`(@TempDir dir: File) {
        val options = StandardJavadocDocletOptions()

        options.addListOption("skip-class-regex", listOf("^a$", "^b$"))

        val text = writeOptions(options, dir)
        assertTrue(text.contains("-skip-class-regex"), text)
        assertTrue(text.contains("^a\$:^b\$"), text)
    }

    @Test
    fun `an option with no values never reaches the javadoc options file`(@TempDir dir: File) {
        val options = StandardJavadocDocletOptions()

        options.addListOption("skip-class-regex", emptyList())

        val text = writeOptions(options, dir)
        assertFalse(text.contains("skip-class-regex"), text)
    }

    private fun writeOptions(options: StandardJavadocDocletOptions, dir: File): String {
        val file = File(dir, "javadoc.options")
        options.write(file)
        return file.readText()
    }
}
