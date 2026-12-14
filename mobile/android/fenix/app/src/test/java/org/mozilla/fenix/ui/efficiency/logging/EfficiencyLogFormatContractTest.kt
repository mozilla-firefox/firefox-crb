/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package org.mozilla.fenix.ui.efficiency.logging

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class EfficiencyLogFormatContractTest {
    private val contractDir = File(checkNotNull(System.getProperty("fenix.efficiencyLogFormatDir")))
    private val sources =
        checkNotNull(System.getProperty("fenix.efficiencyLogFormatSources")).split(',').associateWith { path ->
            contractDir.resolve(path).readText()
        }
    private val contract = Json.parseToJsonElement(sources.getValue("logging/log-format.json")).jsonObject
    private val structured = contract.getValue("structured").jsonObject

    @Test
    fun failureVocabularyMatchesTheContract() {
        val declarations =
            sources.getValue("core/VerbHost.kt").substringAfter("object Failure {").substringBefore("\n}")
        val declared = Regex("""\bconst val [A-Z_]+\s*=\s*"([^"]+)"""").valuesIn(declarations)
        val promised = structured.getValue("failure_vocabulary").jsonObject.strings("values")

        assertEquals("Failure codes in VerbHost.kt must match log-format.json", promised, declared)
    }

    @Test
    fun consoleTagIndentAndLevelGlyphsMatchTheContract() {
        val console = contract.getValue("console").jsonObject
        val logger = "logging/ConsoleLogger.kt"
        assertEmits(logger, "const val TAG = \"${console.string("tag")}\"")
        val indent = console.string("indent_per_level").substringBefore(' ').toInt()
        assertEmits(logger, "\"${" ".repeat(indent)}\".repeat(")
        console.getValue("levels").jsonObject.forEach { (level, glyph) ->
            assertEmits(logger, "line(\"$level\", $glyph,")
        }
        assertConsoleLine(sources.getValue(logger))
    }

    @Test
    fun consoleLineWithoutBracketsIsRejected() {
        val source = sources.getValue("logging/ConsoleLogger.kt").replace("[\$tag]", "\$tag")

        assertThrows(AssertionError::class.java) { assertConsoleLine(source) }
    }

    @Test
    fun structuredStreamTagMatchesTheContract() {
        assertEmits("logging/JsonSink.kt", "const val TAG = \"${structured.string("tag")}\"")
    }

    @Test
    fun eventEnvelopeMatchesTheContract() {
        assertEventEnvelope(sources.getValue("logging/EventEnvelope.kt"))
    }

    @Test
    fun renamedEnvelopeKeysAndChangedSchemaVersionAreRejected() {
        val source = sources.getValue("logging/EventEnvelope.kt")
        val version = structured.getValue("event_envelope").jsonObject.string("version").toInt()
        for ((before, after) in
            listOf(
                "\"eventEnvelope\" to" to "\"renamedEnvelope\" to",
                "\"attemptId\" to" to "\"renamedAttemptId\" to",
                "const val SCHEMA_VERSION = $version" to "const val SCHEMA_VERSION = ${version + 1}",
            )) {
            assertThrows(AssertionError::class.java) { assertEventEnvelope(source.replace(before, after)) }
        }
    }

    @Test
    fun reporterScopeTypesAndStepOutcomesMatchTheContract() {
        val reporter = sources.getValue("logging/TimedReporter.kt")
        for ((field, enumName) in listOf("scope_types" to "Type", "outcomes" to "Outcome")) {
            val body = reporter.substringAfter("enum class $enumName(").substringAfter(") {").substringBefore("\n    }")
            val declared = Regex("""(?m)^\s+([A-Z_]+)\(""").valuesIn(body)
            assertEquals("TimedReporter $enumName must match log-format.json", structured.strings(field), declared)
        }
    }

    @Test
    fun testStatusesAndTerminalFailureKindsMatchTheContract() {
        val statusBody =
            sources.getValue("logging/StepLogger.kt").substringAfter("enum class TestStatus {").substringBefore("\n}")
        val statuses = Regex("""(?m)^\s+([A-Z_]+),""").valuesIn(statusBody)
        assertEquals("TestStatus must match log-format.json", structured.strings("test_statuses"), statuses)

        val kindsBody =
            sources
                .getValue("logging/AttemptFinalization.kt")
                .substringAfter("val failureKind =")
                .substringBefore("return mapOf(")
        val kinds = Regex("""->\s*"([^"]+)"""").valuesIn(kindsBody)
        assertEquals(
            "AttemptFinalization failure kinds must match log-format.json",
            structured.strings("terminal_failure_kinds"),
            kinds,
        )
    }

    @Test
    fun screenDumpMarkersTagAndLayersMatchTheContract() {
        val dump = "helpers/ScreenDump.kt"
        val markers = contract.getValue("screen_dump").jsonObject
        for (name in listOf("tag", "begin", "end")) {
            assertEmits(dump, "const val ${name.uppercase()} = \"${markers.string(name)}\"")
        }
        val layers = Regex(""""layer"\s+to\s+"([^"]+)"""").valuesIn(sources.getValue(dump))
        assertEquals("ScreenDump layers must match log-format.json", structured.strings("dump_layers"), layers)
    }

    @Test
    fun everyPromisedRecordEmitsItsRequiredFields() {
        assertRecordFields(sources)
    }

    @Test
    fun testEndWithoutStatusIsRejected() {
        val logger = "logging/LoggerFactory.kt"
        val changed =
            sources +
                (logger to
                    sources.getValue(logger).replace("\"status\" to status.name", "\"renamedStatus\" to status.name"))
        val failure = assertThrows(AssertionError::class.java) { assertRecordFields(changed) }

        assertTrue(failure.message.orEmpty().contains("$logger emits testEnd without required fields [status]"))
    }

    private fun assertConsoleLine(source: String) {
        assertTrue(
            "ConsoleLogger must emit bracketed levels in the console line consumed by effpretty",
            "Log.i(TAG, \"\${indent(level)}[\$tag] \$icon \$msg\")" in source,
        )
    }

    private fun assertEventEnvelope(source: String) {
        val envelope = structured.getValue("event_envelope").jsonObject
        val container = envelope.string("container_field")
        val versionField = envelope.string("version_field")
        val payload = multilineMap.find(source.substringAfter("val eventEnvelope =", ""))?.groupValues?.get(2).orEmpty()
        val emitted = multilineMap.find(source.substringAfter("return fields +", ""))?.groupValues?.get(2).orEmpty()
        assertTrue("EventEnvelope must emit $container", "\"$container\" to eventEnvelope" in emitted)
        val missing = envelope.strings("required") - mapKey.valuesIn(payload)
        assertTrue("$container is missing required fields $missing", missing.isEmpty())
        assertTrue(
            "EventEnvelope must emit the schema version in $versionField",
            "\"$versionField\" to SCHEMA_VERSION" in payload,
        )
        val schemaVersion = Regex("""\bconst val SCHEMA_VERSION\s*=\s*(\d+)""").find(source)?.groupValues?.get(1)
        assertEquals(
            "EventEnvelope schema version must match log-format.json",
            envelope.string("version"),
            schemaVersion,
        )
    }

    private fun assertRecordFields(producers: Map<String, String>) {
        val required = structured.getValue("record_types").jsonObject
        val emitted = mutableSetOf<String>()
        for ((path, source) in producers.filterKeys { it.endsWith(".kt") }) {
            val records =
                recordCall.findAll(source).map { match ->
                    match.groupValues[2] to (match.groupValues[3] + match.groupValues[4])
                } + typedRecord.findAll(source).map { it.groupValues[2] to it.groupValues[3] }
            for ((name, payload) in records) {
                if (name !in required) continue
                emitted += name
                val fields = mapKey.valuesIn(payload) + forwardedFields(name, payload, producers)
                val missing = required.strings(name) - fields
                assertTrue("$path emits $name without required fields $missing", missing.isEmpty())
            }
        }

        val missing = required.keys - emitted
        assertTrue(
            "No producer for $missing. Check the emitters registered in Fenix's app/build.gradle.",
            missing.isEmpty(),
        )
    }

    private fun forwardedFields(name: String, payload: String, producers: Map<String, String>): Set<String> {
        val forwarded =
            when (name) {
                "attemptEnd" ->
                    producers
                        .getValue("logging/AttemptFinalization.kt")
                        .substringAfter("fun terminalFields(", "")
                        .substringBefore("companion object")
                        .takeIf { "attemptFinalization.terminalFields(" in payload }
                "stepEnd" ->
                    producers
                        .getValue("logging/TimedReporter.kt")
                        .substringAfter("val args =", "")
                        .substringBefore("forwarder?.stepEnd(")
                        .takeIf { "step.args +" in payload }
                "environmentPreflight",
                "environmentRestore" ->
                    producers
                        .getValue("helpers/EfficiencyTestRule.kt")
                        .substringAfter("private fun record(", "")
                        .substringBefore("private data class")
                        .takeIf { payload.trim() == "before, after" }
                else -> null
            }
        return mapKey.valuesIn(forwarded.orEmpty())
    }

    private fun assertEmits(path: String, declaration: String) {
        assertTrue("$path must contain $declaration to match log-format.json", declaration in sources.getValue(path))
    }

    private fun JsonObject.string(key: String) = getValue(key).jsonPrimitive.content

    private fun JsonObject.strings(key: String) = getValue(key).jsonArray.map { it.jsonPrimitive.content }.toSet()

    private fun Regex.valuesIn(source: String) = findAll(source).map { it.groupValues[1] }.toSet()

    private companion object {
        val mapKey = Regex(""""([^"]+)"\s+to\s+""")
        val multilineMap = Regex("""(?m)^([ \t]*)mapOf\([ \t]*\n([\s\S]*?)^\1\)""")
        val recordCall =
            Regex("""(?m)^([ \t]*)[\w?.]*\b(?:record|emit)\(\s*"([^"]+)",(?:([^\n]*)\)[ \t]*$|([\s\S]*?)^\1\))""")
        val typedRecord = Regex("""(?m)^([ \t]*)mapOf\(\s*"type"\s+to\s+"([^"]+)",([\s\S]*?)^\1\)""")
    }
}
